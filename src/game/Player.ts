import { CONFIG } from '../config';
import type { Bot } from './Bot';
import { PowerUpType, PlayerSnapshot } from '../types';
import { clamp } from '../util/math';

/**
 * A single spark. Holds all mutable state and the per-tick physics.
 * The World owns collisions, scoring and hazards; this class owns motion.
 */
export class Player {
  readonly id: string;
  readonly seat: number;
  name: string;
  isBot: boolean;
  /** Set by Bot.attach; World drives the bot each tick through this link. */
  bot: Bot | null = null;

  x = 0;
  y = 0;
  vx = 0;
  vy = 0;

  light = CONFIG.player.startLight;
  combo = 0;
  comboTimer = 0;
  score = 0;

  dashT = 0;
  dashDx = 0;
  dashDy = 0;
  dashCooldown = 0;
  wallKickCooldown = 0;
  nearMissCd = 0;
  kickChain = 0;
  firstBlood = false;

  powerup: PowerUpType | null = null;
  powerupT = 0;
  /** Time-shard slow timer (s remaining); scales move speed while > 0. */
  slowT = 0;
  fastFall = false;

  /** Set true the moment a dash begins; the World uses it for counters. */
  dashStartedAt = -Infinity;
  /** Last time this player was hit by a rival dash (for refund logic). */
  hitByDashAt = -Infinity;

  shadow = false;
  /** Shadow revive progress (0..1). */
  revive = 0;

  // input (written by the InputManager each tick)
  moveX = 0;
  moveY = 0;
  wantDash = false;
  wantDashX = 0;
  wantDashY = 0;
  wantFastFall = false;
  wantWallKick = false;
  wantPowerUp = false;

  // render-only trail ring
  trail: { x: number; y: number }[] = [];

  constructor(id: string, seat: number, name: string, isBot: boolean) {
    this.id = id;
    this.seat = seat;
    this.name = name;
    this.isBot = isBot;
  }

  get radius(): number {
    const c = CONFIG.player;
    return c.baseRadius + this.light * c.radiusPerLight;
  }

  /** Horizontal speed scales with light. */
  get speed(): number {
    const c = CONFIG.player;
    return c.baseMoveSpeed + this.light * c.speedPerLight;
  }

  /** Score multiplier: light drives it, combo amplifies it. */
  get multiplier(): number {
    const lightFactor = 0.5 + this.light / CONFIG.player.maxLight; // 0.5..1.5
    const comboFactor = 1 + Math.min(this.combo, CONFIG.combo.maxMultiplier) * 0.4;
    return lightFactor * comboFactor;
  }

  spendLight(amount: number): boolean {
    if (this.light - amount < 0) return false;
    this.light -= amount;
    return true;
  }

  gainLight(amount: number): void {
    this.light = clamp(this.light + amount, 0, CONFIG.player.maxLight);
  }

  /** Register a chained action; refreshes the combo window. */
  chainAction(): void {
    this.combo = Math.min(this.combo + 1, CONFIG.combo.maxMultiplier);
    this.comboTimer = CONFIG.combo.window;
  }

  tickCombo(dt: number): void {
    if (this.comboTimer > 0) {
      this.comboTimer -= dt;
      if (this.comboTimer <= 0) this.combo = 0;
    }
  }

  /** Advance motion by dt. gravityDir is +1 (down) or -1 (flipped). */
  integrate(dt: number, gravityDir: number, windX: number): void {
    const c = CONFIG.player;

    // Horizontal: snap toward the input-driven target speed (slowed by time shard).
    const slow = this.slowT > 0 ? CONFIG.powerups.timeSlow : 1;
    const targetVx = this.moveX * this.speed * slow;
    this.vx += (targetVx - this.vx) * Math.min(1, dt * 12);
    this.vx += windX * dt;

    // Vertical: gravity, modified by fast-fall and dash.
    let g = c.gravity * gravityDir;
    if (this.fastFall) g *= c.fastFallMultiplier;
    this.vy += g * dt;

    // Dash overrides velocity along its direction while active.
    if (this.dashT > 0) {
      this.dashT -= dt;
      this.vx = this.dashDx * CONFIG.dash.impulse;
      this.vy = this.dashDy * CONFIG.dash.impulse;
    }

    // Clamp fall speed.
    const maxFall = c.maxFallSpeed * (this.fastFall ? c.fastFallMultiplier : 1);
    this.vy = clamp(this.vy, -maxFall * 2, maxFall);

    this.x += this.vx * dt;
    this.y += this.vy * dt;

    // Cooldowns.
    if (this.dashCooldown > 0) this.dashCooldown -= dt;
    if (this.wallKickCooldown > 0) this.wallKickCooldown -= dt;

    // Power-up timer.
    if (this.powerupT > 0) {
      this.powerupT -= dt;
      if (this.powerupT <= 0) this.powerup = null;
    }

    // Time-shard slow timer.
    if (this.slowT > 0) {
      this.slowT = Math.max(0, this.slowT - dt);
    }

    // Trail (render only).
    this.trail.push({ x: this.x, y: this.y });
    if (this.trail.length > CONFIG.effects.trailLength) this.trail.shift();
  }

  toSnapshot(): PlayerSnapshot {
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
      bot: this.isBot,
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
}