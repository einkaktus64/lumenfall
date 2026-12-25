/** Cross-cutting types shared by the simulation, renderer and network layers. */

export type PowerUpType = 'chain' | 'blackhole' | 'decoy' | 'timeshard' | 'mirror';

export const POWERUP_TYPES: readonly PowerUpType[] = [
  'chain',
  'blackhole',
  'decoy',
  'timeshard',
  'mirror',
] as const;

export const POWERUP_LABELS: Record<PowerUpType, string> = {
  chain: 'Chain Lightning',
  blackhole: 'Black Hole',
  decoy: 'Decoy',
  timeshard: 'Time Shard',
  mirror: 'Mirror Shield',
};

export type ShaftPhase = 'lasers' | 'mirrors' | 'gravity' | 'crumble' | 'wind' | 'blackout';

export const PHASE_ORDER: readonly ShaftPhase[] = [
  'lasers',
  'mirrors',
  'gravity',
  'crumble',
  'wind',
] as const;

export type Difficulty = 'easy' | 'medium' | 'hard';

export type MatchMode = 'quick' | 'daily' | 'online';

export type ScreenId =
  | 'title'
  | 'mode'
  | 'lobby'
  | 'game'
  | 'results'
  | 'settings'
  | 'tutorial';

/** Compact, serializable per-player state (also the network snapshot unit). */
export interface PlayerSnapshot {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  light: number;
  combo: number;
  score: number;
  shadow: boolean;
  bot: boolean;
  /** Dash active timer (s remaining). */
  dashT: number;
  /** Dash direction (unit vector). */
  dx: number;
  dy: number;
  /** Active power-up (null if none). */
  powerup: PowerUpType | null;
  powerupT: number;
  /** Time-shard slow timer (s remaining); scales move speed while > 0. */
  slowT: number;
  /** Whether this player is currently dashing into something (for counters). */
  dashing: boolean;
  /** Wall-kick chain count. */
  kickChain: number;
  /** True if this player scored the match's first kill. */
  firstBlood: boolean;
  /** Color seat index. */
  seat: number;
}

/** Input message a client sends to the authoritative host. */
export interface InputMessage {
  /** Movement axis in [-1, 1]. */
  mx: number;
  my: number;
  /** Edge-triggered flags packed as bits. */
  flags: number;
  /** Monotonic input sequence for reconciliation. */
  seq: number;
  /** Client tick for interpolation alignment. */
  t: number;
}

export const INPUT_FLAG_DASH = 1;
export const INPUT_FLAG_FASTFALL = 2;
export const INPUT_FLAG_WALLKICK = 4;
export const INPUT_FLAG_POWERUP = 8;

/** World snapshot the host broadcasts to clients. */
export interface WorldSnapshot {
  /** Host clock in seconds. */
  t: number;
  /** Darkness Y position. */
  darknessY: number;
  /** Current shaft phase. */
  phase: ShaftPhase;
  /** Seconds until the next phase change (or blackout). */
  phaseT: number;
  /** Gravity direction: 1 = down, -1 = flipped. */
  gravityDir: number;
  players: PlayerSnapshot[];
  /** Active power-up pickups on the field. */
  pickups: { id: number; type: PowerUpType; x: number; y: number }[];
  /** Match elapsed seconds. */
  elapsed: number;
  /** Whether the match has ended. */
  over: boolean;
}

/** Lobby / room metadata exchanged before the match. */
export interface LobbyPlayer {
  id: string;
  name: string;
  ready: boolean;
  host: boolean;
  seat: number;
}