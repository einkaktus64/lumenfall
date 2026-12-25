/** Client-side prediction and remote-player interpolation.
 *
 * The host broadcasts WorldSnapshot ~15 Hz. Clients render remote players by
 * interpolating between buffered snapshots at a fixed lag behind the latest
 * host time (no extrapolation => no snap-backs). The local player is driven
 * by a lightweight mirror advanced from local inputs (responsive), then
 * gently reconciled toward each arriving snapshot (host-authoritative).
 */

import { CONFIG } from '../config';
import type {
  InputMessage,
  PlayerSnapshot,
  WorldSnapshot,
} from '../types';
import { INPUT_FLAG_DASH, INPUT_FLAG_FASTFALL, type PowerUpType } from '../types';
import { lerp, clamp } from '../util/math';

/** Seconds of interpolation lag for remote players (smooths 15 Hz -> 60 Hz). */
const RENDER_LAG: number = 0.05;
/** Maximum age of buffered snapshots (seconds), relative to the newest. */
const BUFFER_MAX_AGE: number = 0.25;
/** Reconciliation speed for the local mirror (per second, 0..1). */
const RECONCILE_RATE: number = 8;

export interface SnapshotFrame {
  readonly t: number;
  readonly snap: WorldSnapshot;
}

/** Ring-ish buffer of host snapshots keyed by host clock (snap.t). */
export class SnapshotBuffer {
  private readonly frames: SnapshotFrame[] = [];

  push(snap: WorldSnapshot): void {
    this.frames.push({ t: snap.t, snap });
    this.gc();
  }

  private gc(): void {
    const last = this.frames[this.frames.length - 1];
    if (!last) return;
    const cutoff = last.t - BUFFER_MAX_AGE;
    let i = 0;
    while (i < this.frames.length) {
      const frame = this.frames[i];
      if (!frame || frame.t >= cutoff) break;
      i += 1;
    }
    if (i > 0) this.frames.splice(0, i);
  }

  /** Latest snapshot, or null when empty. */
  latest(): WorldSnapshot | null {
    const last = this.frames[this.frames.length - 1];
    return last ? last.snap : null;
  }

  /** Earliest snapshot host time, or null when empty. */
  earliestT(): number | null {
    const first = this.frames[0];
    return first ? first.t : null;
  }

  /** The two snapshots bracketing hostTime. */
  bracket(hostTime: number): {
    low: WorldSnapshot | null;
    high: WorldSnapshot | null;
  } {
    let low: WorldSnapshot | null = null;
    let high: WorldSnapshot | null = null;
    for (const frame of this.frames) {
      if (frame.t <= hostTime) {
        low = frame.snap;
      } else {
        high = frame.snap;
        break;
      }
    }
    return { low, high };
  }
}

/** Minimal mirror of the local player, advanced from local inputs only.
 * Collisions and host-only logic are not mirrored; snapshot reconciliation
 * corrects drift. Enough for responsive local prediction.
 */
export class MirrorPlayer {
  readonly id: string;
  readonly seat: number;

  x = 0;
  y = 0;
  vx = 0;
  vy = 0;
  light = CONFIG.player.startLight;
  combo = 0;
  score = 0;
  shadow = false;
  dashT = 0;
  dashDx = 0;
  dashDy = 0;
  dashCooldown = 0;
  powerup: PowerUpType | null = null;
  powerupT = 0;
  slowT = 0;
  kickChain = 0;
  firstBlood = false;

  constructor(id: string, seat: number) {
    this.id = id;
    this.seat = seat;
  }

  /** Adopt a host snapshot as the new reconciliation base. */
  reconcile(snap: PlayerSnapshot): void {
    this.x = snap.x;
    this.y = snap.y;
    this.vx = snap.vx;
    this.vy = snap.vy;
    this.light = snap.light;
    this.combo = snap.combo;
    this.score = snap.score;
    this.shadow = snap.shadow;
    this.dashT = snap.dashT;
    this.dashDx = snap.dx;
    this.dashDy = snap.dy;
    this.powerup = snap.powerup;
    this.powerupT = snap.powerupT;
    this.slowT = snap.slowT;
    this.kickChain = snap.kickChain;
    this.firstBlood = snap.firstBlood;
  }

  snapshot(): PlayerSnapshot {
    return {
      id: this.id,
      x: this.x,
      y: this.y,
      vx: this.vx,
      vy: this.vy,
      light: this.light,
      combo: this.combo,
      score: this.score,
      shadow: this.shadow,
      bot: false,
      dashT: this.dashT,
      dx: this.dashDx,
      dy: this.dashDy,
      powerup: this.powerup,
      powerupT: this.powerupT,
      slowT: this.slowT,
      dashing: this.dashT > 0,
      kickChain: this.kickChain,
      firstBlood: this.firstBlood,
      seat: this.seat,
    };
  }

  /** Advance one tick from a local input message. */
  apply(input: InputMessage, gravityDir: number, dt: number): void {
    const c = CONFIG.player;
    const fastFall = (input.flags & INPUT_FLAG_FASTFALL) !== 0;
    const wantDash = (input.flags & INPUT_FLAG_DASH) !== 0;

    const speed = c.baseMoveSpeed + this.light * c.speedPerLight;
    this.vx += (input.mx * speed - this.vx) * Math.min(1, dt * 12);

    let g = c.gravity * gravityDir;
    if (fastFall) g *= c.fastFallMultiplier;
    this.vy += g * dt;

    if (wantDash && this.dashCooldown <= 0 && !this.shadow && this.light >= CONFIG.dash.cost) {
      this.light = Math.max(0, this.light - CONFIG.dash.cost);
      this.dashT = CONFIG.dash.activeDuration;
      const len = Math.hypot(input.mx, input.my);
      if (len > 0) {
        this.dashDx = input.mx / len;
        this.dashDy = input.my / len;
      } else {
        this.dashDx = 0;
        this.dashDy = 1;
      }
      this.dashCooldown = CONFIG.dash.cooldown;
    }

    if (this.dashT > 0) {
      this.vx = this.dashDx * CONFIG.dash.impulse;
      this.vy = this.dashDy * CONFIG.dash.impulse;
      this.dashT = Math.max(0, this.dashT - dt);
    }

    const maxFall = c.maxFallSpeed * (fastFall ? c.fastFallMultiplier : 1);
    this.vy = clamp(this.vy, -maxFall * 2, maxFall);

    this.x += this.vx * dt;
    this.y += this.vy * dt;

    this.x = clamp(this.x, -CONFIG.shaft.halfWidth, CONFIG.shaft.halfWidth);
    this.y = clamp(this.y, CONFIG.darkness.startY, CONFIG.shaft.floorY);

    if (this.dashCooldown > 0) this.dashCooldown -= dt;
    if (this.powerupT > 0) {
      this.powerupT -= dt;
      if (this.powerupT <= 0) {
        this.powerup = null;
      }
    }
  }
}

/** Interpolate one remote player between two bracketing snapshots. */
function lerpPlayer(a: PlayerSnapshot, b: PlayerSnapshot, f: number): PlayerSnapshot {
  return {
    id: a.id,
    x: lerp(a.x, b.x, f),
    y: lerp(a.y, b.y, f),
    vx: lerp(a.vx, b.vx, f),
    vy: lerp(a.vy, b.vy, f),
    light: lerp(a.light, b.light, f),
    combo: a.combo,
    score: a.score,
    shadow: a.shadow,
    bot: a.bot,
    dashT: lerp(a.dashT, b.dashT, f),
    dx: lerp(a.dx, b.dx, f),
    dy: lerp(a.dy, b.dy, f),
    powerup: a.powerup,
    powerupT: lerp(a.powerupT, b.powerupT, f),
    slowT: lerp(a.slowT, b.slowT, f),
    dashing: a.dashing,
    kickChain: a.kickChain,
    firstBlood: a.firstBlood,
    seat: a.seat,
  };
}

/** Drives prediction + interpolation for one local peer. */
export class PredictionEngine {
  private readonly buffer = new SnapshotBuffer();
  private localId = '';
  private mirror: MirrorPlayer | null = null;
  private gravityDir = 1;
  private lastRenderMs = 0;
  private reconcileTarget: PlayerSnapshot | null = null;
  private reconcileAlpha = 0;

  /** Initialise with the local peer id. Called once at session start. */
  setLocal(peerId: string): void {
    this.localId = peerId;
  }

  /** Feed a snapshot received from the host. */
  addSnapshot(snap: WorldSnapshot): void {
    this.buffer.push(snap);
    this.gravityDir = snap.gravityDir;
    const own = snap.players.find((p) => p.id === this.localId);
    if (!own) return;
    if (!this.mirror) {
      this.mirror = new MirrorPlayer(own.id, own.seat);
    }
    this.reconcileTarget = own;
    this.reconcileAlpha = 0;
  }

  /** Apply one local input to the mirror (call at tick rate, dt = 1/60). */
  addLocalInput(input: InputMessage): void {
    this.mirror?.apply(input, this.gravityDir, 1 / CONFIG.sim.tickRate);
  }

  /** Produce the render state for the given render clock. */
  render(nowMs: number): {
    snapshot: WorldSnapshot | null;
    own: PlayerSnapshot | null;
    others: ReadonlyMap<string, PlayerSnapshot>;
  } {
    const dt = this.lastRenderMs === 0 ? 0 : (nowMs - this.lastRenderMs) / 1000;
    this.lastRenderMs = nowMs;

    this.stepReconcile(dt);

    const latest = this.buffer.latest();
    const others = new Map<string, PlayerSnapshot>();

    if (latest) {
      const earliest = this.buffer.earliestT();
      const target = Math.max(latest.t - RENDER_LAG, earliest ?? latest.t);
      const { low, high } = this.buffer.bracket(target);
      const f = low && high ? (target - low.t) / (high.t - low.t) : 0;

      for (const p of latest.players) {
        if (p.id === this.localId) continue;
        const lp = low?.players.find((x) => x.id === p.id);
        const hp = high?.players.find((x) => x.id === p.id);
        others.set(p.id, lp && hp ? lerpPlayer(lp, hp, f) : lp ?? p);
      }
    }

    let own: PlayerSnapshot | null = null;
    if (this.mirror) {
      own = this.mirror.snapshot();
    } else if (latest) {
      const o = latest.players.find((p) => p.id === this.localId);
      if (o) own = { ...o };
    }

    return { snapshot: latest, own, others };
  }

  private stepReconcile(dt: number): void {
    if (!this.reconcileTarget || !this.mirror) return;
    this.reconcileAlpha = Math.min(1, this.reconcileAlpha + dt * RECONCILE_RATE);
    const k = this.reconcileAlpha;
    const t = this.reconcileTarget;
    this.mirror.x = lerp(this.mirror.x, t.x, k);
    this.mirror.y = lerp(this.mirror.y, t.y, k);
    this.mirror.vx = lerp(this.mirror.vx, t.vx, k);
    this.mirror.vy = lerp(this.mirror.vy, t.vy, k);
    if (k >= 1) {
      this.mirror.reconcile(t);
      this.reconcileTarget = null;
    }
  }
}
