/** Public API of the Lumenfall network layer (src/net).
 *
 * The app shell wires NetSession; RoomManager and PredictionEngine are
 * exposed for advanced use / testing.
 */

export {
  type NetSession,
  type NetSessionEvents,
  type NetSessionOptions,
} from './session';
export { RoomManager, type RoomEvents } from './room';
export { PredictionEngine } from './prediction';
export {
  MAX_PLAYERS,
  NAMESPACE,
  formatRoomCode,
  normalizeRoomCode,
  makeShareLink,
  parseShareLink,
  isNetMessage,
  type NetMessage,
  type LobbyView,
  type MatchStartInfo,
  type RenderState,
} from './protocol';
