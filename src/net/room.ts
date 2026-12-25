/** Trystero room manager for Lumenfall.
 *
 * Thin wrapper around `trystero` (Nostr-based serverless P2P). Exposes the
 * room lifecycle, a single typed action channel for all game messages, and
 * peer join/leave lifecycle. Headless-friendly: no DOM access at module
 * scope and no custom backend.
 */

import {
  joinRoom,
  type DataPayload,
  type MessageAction,
  type PeerTarget,
  type Room,
  type Unsubscribe,
} from 'trystero';
import { isNetMessage, type NetMessage } from './protocol';
import { MAX_PLAYERS } from './protocol';

const NAMESPACE: string = 'lumenfall';

/** Lifecycle events reported by the room manager. */
export interface RoomEvents {
  onPeerJoin?: (peerId: string) => void;
  onPeerLeave?: (peerId: string) => void;
  onMessage?: (message: NetMessage, peerId: string) => void;
  onError?: (error: Error) => void;
}

/** Wraps a Trystero room and one typed action channel. */
export class RoomManager {
  private readonly appId: string;
  private readonly roomId: string;
  private room: Room | null = null;
  private action: MessageAction | null = null;
  private selfPeerId: string | null = null;
  private readonly events: RoomEvents = {};

  constructor(appId: string, roomId: string) {
    this.appId = appId;
    this.roomId = roomId;
  }

  /** This client's peer id, once the room is ready. */
  get peerId(): string | null {
    return this.selfPeerId;
  }

  /** Snapshot of peer ids currently in the room (excludes self). */
  get peerIds(): string[] {
    return this.room ? Object.keys(this.room.getPeers()) : [];
  }

  /** Subscribe to room lifecycle events. Returns an unsubscriber. */
  on(events: RoomEvents): Unsubscribe {
    this.events.onPeerJoin = events.onPeerJoin ?? this.events.onPeerJoin;
    this.events.onPeerLeave = events.onPeerLeave ?? this.events.onPeerLeave;
    this.events.onMessage = events.onMessage ?? this.events.onMessage;
    this.events.onError = events.onError ?? this.events.onError;
    return (): void => {
      this.events.onPeerJoin = undefined;
      this.events.onPeerLeave = undefined;
      this.events.onMessage = undefined;
      this.events.onError = undefined;
    };
  }

  /** Join (or create) the room and wait for the signaling handshake. */
  async connect(): Promise<string> {
    const room = joinRoom(
      { appId: this.appId, identity: 'none', maxUsers: MAX_PLAYERS },
      this.roomId,
    );
    this.room = room;
    this.action = room.makeAction(NAMESPACE);

    this.action.onMessage((data, context) => {
      if (!isNetMessage(data)) return;
      this.events.onMessage?.(data, context.peerId);
    });
    room.onPeerJoin((ctx) => {
      this.events.onPeerJoin?.(ctx.peerId);
    });
    room.onPeerLeave((ctx) => {
      this.events.onPeerLeave?.(ctx.peerId);
    });
    room.onError((err) => {
      this.events.onError?.(new Error(`[${err.code}] ${err.message}`));
    });

    await room.ready;
    const self = await room.getSelf();
    this.selfPeerId = self.peerId;
    return self.peerId;
  }

  /** Send a message to a specific peer (or broadcast when target is null). */
  async send(message: NetMessage, target: PeerTarget | null = null): Promise<void> {
    if (!this.action) {
      throw new Error('RoomManager: not connected');
    }
    await this.action.send(message as unknown as DataPayload, { target });
  }

  /** Broadcast a message to every other peer in the room. */
  broadcast(message: NetMessage): Promise<void> {
    return this.send(message, null);
  }

  /** Leave the room and tear down the session. */
  async leave(): Promise<void> {
    if (this.room) {
      await this.room.leave();
      this.room = null;
      this.action = null;
    }
    this.selfPeerId = null;
  }
}
