/** NetSession — the reusable multiplayer session for Lumenfall.
 *
 * Host-authoritative model:
 *  * The host runs the authoritative World, applies incoming inputs, and
 *    broadcasts WorldSnapshot ~15 Hz plus match control messages.
 *  * Clients stream InputMessage upstream, run a local prediction mirror for
 *    their own spark, and interpolate remote sparks from snapshot buffers.
 *  * Lobby state (presence, names, ready) is host-authoritative; seats are
 *    assigned by the host. Host = first peer by peer id sort at start time.
 *
 * Implemented entirely over Trystero (serverless, Nostr-based P2P); no
 * custom backend, no DOM access at module scope.
 */

import {
  type InputMessage,
  type LobbyPlayer,
  type WorldSnapshot,
} from '../types';
import {
  type NetMessage,
  type LobbyView,
  type MatchStartInfo,
  type RenderState,
  MAX_PLAYERS,
  normalizeRoomCode,
} from './protocol';
import { RoomManager } from './room';
import { PredictionEngine } from './prediction';

export interface NetSessionEvents {
  onLobbyUpdate?: (view: LobbyView) => void;
  onMatchStart?: (info: MatchStartInfo) => void;
  onSnapshot?: (snapshot: WorldSnapshot) => void;
  /** Host only: an input arrived from a peer (deduplicated by seq). */
  onInput?: (peerId: string, input: InputMessage) => void;
  /** A non-host peer disconnected; shell should attach a bot to that seat. */
  onPeerLeave?: (peerId: string) => void;
  /** The host left; end the match cleanly for everyone. */
  onHostGone?: () => void;
  onError?: (error: Error) => void;
}

export interface NetSessionOptions {
  appId?: string;
  events?: NetSessionEvents;
}

/** Lobby player extended with a bot flag for match start. */
interface LobbySeat {
  peerId: string;
  seat: number;
  name: string;
}

/** High-level session over a Trystero room. */
export class NetSession {
  private readonly appId: string;
  private readonly events: NetSessionEvents;
  private room: RoomManager;
  private readonly prediction = new PredictionEngine();

  private selfPeerId: string | null = null;
  private hostId: string | null = null;
  private isHostValue = false;
  private snapshotSeq = 0;
  private lobbyPlayers = new Map<string, LobbyPlayer>();
  /** Peer ids that have requested a rematch (host side). */
  private rematchReady = new Set<string>();
  /** Last input seq applied per peer (host side dedup). */
  private lastInputSeq = new Map<string, number>();

  constructor(options: NetSessionOptions = {}) {
    this.appId = options.appId ?? 'lumenfall';
    this.events = { ...options.events };
    this.room = new RoomManager(this.appId, '');
  }

  // -----------------------------------------------------------------------
  // Read-only state
  // -----------------------------------------------------------------------

  /** Local peer id, null until start() resolves. */
  get peerId(): string | null {
    return this.selfPeerId;
  }

  /** Whether this session is the match authority (host). */
  get isHost(): boolean {
    return this.isHostValue;
  }

  /** Whether the room has been joined. */
  get isConnected(): boolean {
    return this.selfPeerId !== null;
  }

  /** Current lobby view, or null before start() completes. */
  get lobby(): LobbyView | null {
    if (!this.selfPeerId || !this.hostId) return null;
    return {
      players: [...this.lobbyPlayers.values()].sort(
        (a, b) => a.seat - b.seat,
      ),
      host: this.hostId,
      me: this.selfPeerId,
      isHost: this.isHostValue,
      maxPlayers: MAX_PLAYERS,
    };
  }

  // -----------------------------------------------------------------------
  // Lifecycle
  // -----------------------------------------------------------------------

  /** Join (or create) the room and enter the lobby. */
  async start(roomCode: string, name: string): Promise<void> {
    const roomId = normalizeRoomCode(roomCode);
    this.room = new RoomManager(this.appId, roomId);

    this.room.on({
      onPeerJoin: (): void => {
        this.onPeerJoin();
      },
      onPeerLeave: (peerId: string): void => {
        this.onPeerLeave(peerId);
      },
      onMessage: (message: NetMessage, peerId: string): void => {
        this.onMessage(message, peerId);
      },
      onError: (error: Error): void => {
        this.events.onError?.(error);
      },
    });

    const peerId = await this.room.connect();
    this.selfPeerId = peerId;

    // Host election: first peer by peer id sort, fixed for the session.
    const ids = [peerId, ...this.room.peerIds].sort();
    this.hostId = ids[0] ?? null;
    this.isHostValue = peerId === this.hostId;

    await this.room.send({ type: 'lobby-join', name });
    if (this.isHostValue) {
      this.handleLobbyJoin(peerId, name);
    }
    this.prediction.setLocal(peerId);
    this.notifyLobby();
  }

  /** Leave the room and tear down the session. */
  async leave(): Promise<void> {
    this.hostId = null;
    this.isHostValue = false;
    this.selfPeerId = null;
    this.lobbyPlayers.clear();
    this.rematchReady.clear();
    this.lastInputSeq.clear();
    await this.room.leave();
  }

  // -----------------------------------------------------------------------
  // Lobby
  // -----------------------------------------------------------------------

  /** Toggle local ready state (optimistic) and tell the host. */
  async setReady(ready: boolean): Promise<void> {
    const me = this.lobbyPlayers.get(this.selfPeerId!);
    if (me) me.ready = ready;
    this.notifyLobby();
    if (this.isHostValue) {
      await this.broadcastLobbyState();
    } else {
      await this.room.send({ type: 'lobby-ready', ready });
    }
  }

  /** Rename the local player (optimistic) and tell the host. */
  async setName(name: string): Promise<void> {
    const me = this.lobbyPlayers.get(this.selfPeerId!);
    if (me) me.name = name;
    this.notifyLobby();
    if (this.isHostValue) {
      await this.broadcastLobbyState();
    } else {
      await this.room.send({ type: 'lobby-name', name });
    }
  }

  /** Host only: begin the match. Broadcasts match-start; fires onMatchStart
   * locally so the host shell starts its World in lockstep with clients. */
  async startMatch(seed?: number): Promise<void> {
    if (!this.isHostValue) {
      throw new Error('NetSession: only the host can start a match');
    }
    const s = seed ?? (Date.now() >>> 0);
    const players = this.lobbySeats();
    await this.room.broadcast({ type: 'match-start', seed: s, players });
    this.events.onMatchStart?.({
      seed: s,
      host: this.hostId!,
      players,
    });
  }

  // -----------------------------------------------------------------------
  // Match (client -> host)
  // -----------------------------------------------------------------------

  /** Client: stream one input to the host and advance the local prediction
   * mirror. Host: no-op (applies its own input directly to the World). */
  sendInput(input: InputMessage): void {
    if (this.isHostValue || !this.hostId) return;
    this.prediction.addLocalInput(input);
    void this.room.send({ type: 'input', ...input }, this.hostId);
  }

  // -----------------------------------------------------------------------
  // Match (host -> clients)
  // -----------------------------------------------------------------------

  /** Host: broadcast one WorldSnapshot to all clients (~15 Hz). */
  async broadcastSnapshot(snapshot: WorldSnapshot): Promise<void> {
    this.snapshotSeq += 1;
    await this.room.broadcast({
      type: 'snap',
      seq: this.snapshotSeq,
      snapshot,
    });
  }

  /** Host: announce match end. */
  async broadcastMatchFinish(): Promise<void> {
    await this.room.broadcast({ type: 'match-finish' });
  }

  /** Host: start a rematch once every peer has requested one. */
  async requestRematch(): Promise<void> {
    await this.room.broadcast({ type: 'rematch-request' });
    if (this.isHostValue) {
      this.rematchReady.add(this.selfPeerId!);
      this.tryStartRematch();
    }
  }

  // -----------------------------------------------------------------------
  // Client-side prediction (render loop)
  // -----------------------------------------------------------------------

  /** Feed a snapshot received from the host into the interpolation buffer. */
  addSnapshot(snapshot: WorldSnapshot): void {
    this.prediction.addSnapshot(snapshot);
  }

  /** Render state for the current frame: latest snapshot, predicted local
   * player, and interpolated remote players. */
  getRenderState(nowMs: number = Date.now()): RenderState {
    return this.prediction.render(nowMs);
  }

  // -----------------------------------------------------------------------
  // Internal: room event handling
  // -----------------------------------------------------------------------

  private onPeerJoin(): void {
    // Lobby-only concern: the joiner announces itself via lobby-join, which
    // the host answers with lobby-state. Host id is fixed at start(), so
    // nothing else is needed here.
  }

  private onPeerLeave(peerId: string): void {
    this.lobbyPlayers.delete(peerId);
    this.rematchReady.delete(peerId);
    this.lastInputSeq.delete(peerId);

    if (peerId === this.hostId) {
      // Host leaving ends the match for everyone, no orphans.
      this.events.onHostGone?.();
      return;
    }

    this.events.onPeerLeave?.(peerId); // shell attaches a bot to that seat
    this.notifyLobby();
    if (this.isHostValue) {
      void this.broadcastLobbyState();
    }
  }

  private onMessage(message: NetMessage, peerId: string): void {
    switch (message.type) {
      case 'lobby-join':
        if (this.isHostValue) this.handleLobbyJoin(peerId, message.name);
        break;
      case 'lobby-ready':
        if (this.isHostValue) {
          const p = this.lobbyPlayers.get(peerId);
          if (p) p.ready = message.ready;
          void this.broadcastLobbyState();
        }
        break;
      case 'lobby-name':
        if (this.isHostValue) {
          const p = this.lobbyPlayers.get(peerId);
          if (p) p.name = message.name;
          void this.broadcastLobbyState();
        }
        break;
      case 'lobby-state':
        this.applyLobbyState(message);
        break;
      case 'input':
        if (this.isHostValue) {
          const last = this.lastInputSeq.get(peerId) ?? -1;
          if (message.seq > last) {
            this.lastInputSeq.set(peerId, message.seq);
            this.events.onInput?.(peerId, message);
          }
        }
        break;
      case 'snap':
        if (!this.isHostValue) {
          this.prediction.addSnapshot(message.snapshot);
          this.events.onSnapshot?.(message.snapshot);
        }
        break;
      case 'match-start':
        this.events.onMatchStart?.({
          seed: message.seed,
          host: peerId,
          players: message.players.map((p) => ({ peerId: p.peerId, seat: p.seat, name: p.name })),
        });
        break;
      case 'match-finish':
        // Host authoritative: clients observe snapshot.over instead.
        break;
      case 'rematch-request':
        if (this.isHostValue) {
          this.rematchReady.add(peerId);
          this.tryStartRematch();
        }
        break;
      case 'rematch-start':
        this.events.onMatchStart?.({
          seed: message.seed,
          host: this.hostId!,
          players: this.lobbySeats(),
        });
        break;
    }
  }

  // -----------------------------------------------------------------------
  // Internal: lobby (host)
  // -----------------------------------------------------------------------

  private handleLobbyJoin(peerId: string, name: string): void {
    if (this.lobbyPlayers.size >= MAX_PLAYERS) return;
    const used = new Set<number>(
      [...this.lobbyPlayers.values()].map((p) => p.seat),
    );
    let seat = 0;
    while (used.has(seat)) seat += 1;
    this.lobbyPlayers.set(peerId, {
      id: peerId,
      name,
      ready: false,
      host: peerId === this.hostId,
      seat,
    });
    void this.broadcastLobbyState();
  }

  private async broadcastLobbyState(): Promise<void> {
    await this.room.broadcast({
      type: 'lobby-state',
      players: [...this.lobbyPlayers.values()],
      host: this.hostId!,
    });
  }

  private applyLobbyState(message: {
    type: 'lobby-state';
    players: LobbyPlayer[];
    host: string;
  }): void {
    this.lobbyPlayers.clear();
    for (const p of message.players) this.lobbyPlayers.set(p.id, p);
    this.hostId = message.host;
    this.isHostValue = this.selfPeerId === this.hostId;
    this.notifyLobby();
  }

  private notifyLobby(): void {
    const view = this.lobby;
    if (view) this.events.onLobbyUpdate?.(view);
  }

  /** Human lobby players sorted by seat (bots are local to the host shell). */
  private lobbySeats(): LobbySeat[] {
    return [...this.lobbyPlayers.values()]
      .sort((a, b) => a.seat - b.seat)
      .map((p) => ({ peerId: p.id, seat: p.seat, name: p.name }));
  }

  private tryStartRematch(): void {
    if (!this.isHostValue) return;
    const peers = [...this.lobbyPlayers.keys()];
    if (peers.length === 0) return;
    if (peers.every((p) => this.rematchReady.has(p))) {
      this.rematchReady.clear();
      const seed = Date.now() >>> 0;
      const players = this.lobbySeats();
      void this.room.broadcast({ type: 'rematch-start', seed });
      this.events.onMatchStart?.({
        seed,
        host: this.hostId!,
        players,
      });
    }
  }
}
