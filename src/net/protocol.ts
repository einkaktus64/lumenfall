/** Network protocol for Lumenfall multiplayer.
 *
 * All messages travel over a single Trystero action namespace ('lumenfall')
 * and are discriminated by the `type` field. The host is authoritative:
 * clients stream `input` envelopes upstream; the host broadcasts `snap`
 * envelopes (~15 Hz) and match control envelopes downstream. Lobby state is
 * also host-authoritative and redistributed as `lobby-state`.
 *
 * Wire formats shared with the simulation/renderer layers (PlayerSnapshot,
 * InputMessage, WorldSnapshot, LobbyPlayer) live in src/types.ts.
 */

import { CONFIG } from '../config';
import type {
  InputMessage,
  LobbyPlayer,
  PlayerSnapshot,
  WorldSnapshot,
} from '../types';

/** Max concurrent seats, mirrors CONFIG.sim.maxPlayers. */
export const MAX_PLAYERS: number = CONFIG.sim.maxPlayers;

/** Trystero action namespace used for every Lumenfall message. */
export const NAMESPACE = 'lumenfall';

/** Turn a raw room code (6 alphanumerics) into a display code (ABC-DEF). */
export function formatRoomCode(code: string): string {
  const c = normalizeRoomCode(code);
  if (c.length === 6) return `${c.slice(0, 3)}-${c.slice(3)}`;
  return c;
}

/** Strip the optional dash and normalize case -> 6-char room id. */
export function normalizeRoomCode(code: string): string {
  return code.replace(/-/g, '').toUpperCase();
}

/** Build a share link for a room code (?room=CODE). */
export function makeShareLink(room: string): string {
  const origin =
    typeof location !== 'undefined' && location.origin ? location.origin : '';
  return `${origin}?room=${encodeURIComponent(room)}`;
}

/** Parse a share link, returning the normalized 6-char room id. */
export function parseShareLink(url: string): { room: string } | null {
  try {
    const u = new URL(url);
    const room = u.searchParams.get('room');
    if (!room) return null;
    return { room: normalizeRoomCode(room) };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Lobby messages (host-authoritative lobby state)
// ---------------------------------------------------------------------------

export interface LobbyJoin {
  type: 'lobby-join';
  name: string;
}

export interface LobbyReady {
  type: 'lobby-ready';
  ready: boolean;
}

export interface LobbyName {
  type: 'lobby-name';
  name: string;
}

export interface LobbyState {
  type: 'lobby-state';
  players: LobbyPlayer[];
  host: string;
}

// ---------------------------------------------------------------------------
// Match messages
// ---------------------------------------------------------------------------

export type InputEnvelope = {
  type: 'input';
} & InputMessage;

export interface SnapEnvelope {
  type: 'snap';
  seq: number;
  snapshot: WorldSnapshot;
}

export interface MatchStart {
  type: 'match-start';
  seed: number;
  players: Array<{ peerId: string; seat: number; name: string }>;
}

export interface MatchFinish {
  type: 'match-finish';
}

export interface RematchRequest {
  type: 'rematch-request';
}

export interface RematchStart {
  type: 'rematch-start';
  seed: number;
}

export type NetMessage =
  | LobbyJoin
  | LobbyReady
  | LobbyName
  | LobbyState
  | InputEnvelope
  | SnapEnvelope
  | MatchStart
  | MatchFinish
  | RematchRequest
  | RematchStart;

/** Type guard for wire messages. Data from Trystero arrives as DataPayload. */
export function isNetMessage(value: unknown): value is NetMessage {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    typeof (value as Record<string, unknown>).type === 'string'
  );
}

// ---------------------------------------------------------------------------
// Views consumed by the app shell
// ---------------------------------------------------------------------------

export interface LobbyView {
  /** Lobby players sorted by seat. */
  readonly players: ReadonlyArray<LobbyPlayer>;
  /** Peer id of the current lobby host (match authority). */
  readonly host: string;
  /** This client's peer id. */
  readonly me: string;
  readonly isHost: boolean;
  readonly maxPlayers: number;
}

export interface MatchStartInfo {
  seed: number;
  /** Peer id of the match authority (host). */
  readonly host: string;
  /** Human players only; the host shell fills remaining seats with bots. */
  readonly players: ReadonlyArray<{
    peerId: string;
    seat: number;
    name: string;
  }>;
}

export interface RenderState {
  /** Latest authoritative snapshot received from the host. */
  readonly snapshot: WorldSnapshot | null;
  /** Predicted state of the local player (client-side prediction). */
  readonly own: PlayerSnapshot | null;
  /** Interpolated states of remote players keyed by peer id. */
  readonly others: ReadonlyMap<string, PlayerSnapshot>;
}
