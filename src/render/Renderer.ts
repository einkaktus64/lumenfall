/**
 * Lumenfall — neon-on-darkness renderer (PixiJS 8).
 *
 * Render-only: reads WorldSnapshot / PlayerSnapshot / GameEvent[] and draws.
 * Never mutates game state. All tuning comes from src/config.ts.
 *
 * Coordinate mapping:
 *   World:  x in [-halfWidth, +halfWidth], y grows down,
 *           playable band is y in [darkness.startY, floorY].
 *   Screen: shaft bounding box is fit into the viewport with margins,
 *           centered horizontally; transform computed in resize().
 *
 *   screenX = offsetX + (worldX + halfWidth) * scale
 *   screenY = offsetY + (worldY - startY) * scale
 *
 *   Implemented by placing worldContainer at
 *   (offsetX + halfWidth*scale, offsetY - startY*scale) with scale set,
 *   so children are drawn in raw world coordinates. Screen shake offsets
 *   worldContainer.position each frame.
 */

import { Application, Container, Graphics } from 'pixi.js';
import { CONFIG, COLORS, type Settings } from '../config';
import {
  WorldSnapshot,
  PlayerSnapshot,
  PowerUpType,
  ShaftPhase,
} from '../types';
import type { GameEvent } from '../game/World';
import { SlotRing } from '../util/pool';
import { clamp, lerp, dist } from '../util/math';

const TAU = Math.PI * 2;
const MAX_PLAYERS = CONFIG.sim.maxPlayers;

type TierName = 'low' | 'medium' | 'high';

interface Tier {
  maxParticles: number;
  trailSamples: number;
  bloomLayers: number;
  particleLife: number;
}

const TIERS: Record<TierName, Tier> = {
  low: {
    maxParticles: 40,
    trailSamples: 3,
    bloomLayers: 1,
    particleLife: 0.25,
  },
  medium: {
    maxParticles: 80,
    trailSamples: 6,
    bloomLayers: 2,
    particleLife: 0.4,
  },
  high: {
    maxParticles: CONFIG.effects.maxParticles,
    trailSamples: CONFIG.effects.trailLength,
    bloomLayers: 3,
    particleLife: 0.6,
  },
};

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  color: number;
  size: number;
  alpha: number;
}

export class Renderer {
  private readonly stage: Container;

  // Layer containers
  private readonly worldContainer: Container;
  private readonly bgGraphics: Graphics;
  private readonly shaftGraphics: Graphics;
  private readonly darknessFill: Graphics;
  private readonly darknessEdge: Graphics;
  private readonly hazardsGraphics: Graphics;
  private readonly hazardsGlow: Graphics;
  private readonly playersGraphics: Graphics;
  private readonly particlesGraphics: Graphics;
  private readonly pickupsGraphics: Graphics;
  private readonly flashOverlay: Graphics;

  // Transform (world -> screen), computed in resize()
  private screenW = 0;
  private screenH = 0;
  private worldW = 0;
  private worldH = 0;
  private offsetX = 0;
  private offsetY = 0;
  private baseX = 0;
  private baseY = 0;

  // Quality / auto-degrade
  private tier: TierName = 'high';
  private readonly frameTimes: number[] = new Array(60);
  private frameIndex = 0;
  private fpsValue = 60;
  private degradeCheckTimer = 0;

  // Particle tracking
  private activeParticleCount = 0;

  // Screenshake
  private shakeMagnitude = 0;
  private shakeTarget = 0;
  private shakeSeed = 1;

  // Hit-stop / slow-mo timers (render-only; shell reads getters)
  private hitStopRemaining = 0;
  private slowMoRemaining = 0;

  // Phase change tracking
  private phaseFlashRemaining = 0;
  private lastPhase: ShaftPhase | null = null;

  // Per-player last world position (for dash trails)
  private readonly playerLastX = new Float64Array(MAX_PLAYERS);
  private readonly playerLastY = new Float64Array(MAX_PLAYERS);

  // Particle pool
  private readonly particles: SlotRing<Particle>;

  // Real-time frame tracking
  private lastSyncTime = 0;
  private lastSnapshotT = 0;

  constructor(app: Application) {
    this.stage = app.stage;

    const quality = CONFIG.quality;
    const capacity =
      quality.maxDpr >= 2
        ? CONFIG.effects.maxParticles
        : Math.floor(CONFIG.effects.maxParticles * 0.7);
    this.particles = new SlotRing<Particle>(capacity, () => ({
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      life: 0,
      maxLife: 0,
      color: 0,
      size: 1,
      alpha: 1,
    }));

    // Apply device pixel ratio cap from quality config
    try {
      const dpr = Math.min(window.devicePixelRatio ?? 1, quality.maxDpr);
      app.renderer.resolution = dpr;
    } catch {
      // resolution may be read-only on some backends; ignore
    }

    // ---- Layer stack ----
    this.bgGraphics = new Graphics();
    this.stage.addChild(this.bgGraphics);

    this.worldContainer = new Container();
    this.stage.addChild(this.worldContainer);

    this.shaftGraphics = new Graphics();
    this.worldContainer.addChild(this.shaftGraphics);

    this.darknessFill = new Graphics();
    this.worldContainer.addChild(this.darknessFill);

    this.darknessEdge = new Graphics();
    this.darknessEdge.blendMode = 'add';
    this.worldContainer.addChild(this.darknessEdge);

    this.hazardsGraphics = new Graphics();
    this.worldContainer.addChild(this.hazardsGraphics);

    this.hazardsGlow = new Graphics();
    this.hazardsGlow.blendMode = 'add';
    this.worldContainer.addChild(this.hazardsGlow);

    this.playersGraphics = new Graphics();
    this.playersGraphics.blendMode = 'add';
    this.worldContainer.addChild(this.playersGraphics);

    this.particlesGraphics = new Graphics();
    this.particlesGraphics.blendMode = 'add';
    this.worldContainer.addChild(this.particlesGraphics);

    this.pickupsGraphics = new Graphics();
    this.pickupsGraphics.blendMode = 'add';
    this.worldContainer.addChild(this.pickupsGraphics);

    this.flashOverlay = new Graphics();
    this.stage.addChild(this.flashOverlay);

    // Initial transform
    this.resize(window.innerWidth, window.innerHeight);
  }

  /* ------------------------------------------------------------------ */
  /* Public API                                                         */
  /* ------------------------------------------------------------------ */

  /** Current measured FPS. */
  public fps(): number {
    return this.fpsValue;
  }

  /** Current quality tier (auto-degrade tracked internally). */
  public get tierName(): TierName {
    return this.tier;
  }

  /** Whether hit-stop is currently active (shell should freeze the sim). */
  public get hitStopActive(): boolean {
    return this.hitStopRemaining > 0;
  }

  /** Current slow-mo time scale (1 = normal, <1 = slow). */
  public get slowMoScale(): number {
    return this.slowMoRemaining > 0 ? CONFIG.effects.slowMoScale : 1;
  }

  /** Request hit-stop freeze for `seconds`. Shell calls this on strong hits. */
  public hitStop(seconds: number): void {
    if (seconds > this.hitStopRemaining) {
      this.hitStopRemaining = seconds;
    }
  }

  /** Trigger slow-mo (e.g. final kill) for `seconds`. */
  public triggerSlowMo(seconds: number): void {
    if (seconds > this.slowMoRemaining) {
      this.slowMoRemaining = seconds;
    }
  }

  /**
   * Sync render state from a world snapshot + event batch.
   * Called once per rendered frame by the app shell.
   */
  public sync(
    snapshot: WorldSnapshot,
    events: GameEvent[],
    settings: Settings,
    localPlayerId: string,
  ): void {
    // Auto-detect match restart: if snapshot.t decreases, reset render state.
    if (snapshot.t < this.lastSnapshotT) {
      this.reset();
    }
    this.lastSnapshotT = snapshot.t;

    const now = performance.now();
    let dt = this.lastSyncTime === 0 ? 1 / 60 : (now - this.lastSyncTime) / 1000;
    if (dt <= 0 || dt > 0.2) dt = 1 / 60; // guard against tabs / stalls
    this.lastSyncTime = now;

    // Update quality tier (auto-degrade)
    this.updateQuality(settings, dt);

    const tier = TIERS[this.tier];
    const reduceShake = settings.reduceShake;
    const reduceFlashing = settings.reduceFlashing;

    // --- Timers ---
    if (this.hitStopRemaining > 0) {
      this.hitStopRemaining = Math.max(0, this.hitStopRemaining - dt);
    }
    if (this.slowMoRemaining > 0) {
      this.slowMoRemaining = Math.max(0, this.slowMoRemaining - dt);
    }
    if (this.phaseFlashRemaining > 0) {
      this.phaseFlashRemaining = Math.max(0, this.phaseFlashRemaining - dt);
    }

    // --- Screenshake ---
    this.applyEventShake(events, reduceShake);
    this.decayShake(dt);

    // --- Auto hit-stop / slow-mo from events (manual hooks also available) ---
    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      if (!ev) continue;
      if (
        (ev.type === 'hit' || ev.type === 'counter' || ev.type === 'kick') &&
        (ev.intensity ?? 1) >= 1
      ) {
        this.hitStop(CONFIG.effects.hitStop);
      }
      if (ev.type === 'end') {
        this.triggerSlowMo(CONFIG.effects.slowMoDuration);
      }
    }
    const shakeOffset = this.computeShakeOffset();

    // --- Transform ---
    this.worldContainer.position.set(this.baseX + shakeOffset.x, this.baseY + shakeOffset.y);

    // --- Background ---
    this.drawBackground();

    // --- Shaft: walls + floor ---
    this.drawShaft();

    // --- Darkness curtain ---
    this.drawDarkness(snapshot.darknessY);

    // --- Hazards per phase ---
    this.drawHazards(snapshot, reduceFlashing);

    // --- Pickups ---
    this.drawPickups(snapshot.pickups);

    // --- Players ---
    this.drawPlayers(snapshot.players, localPlayerId, tier);

    // --- Particles (bursts from events) ---
    this.emitEventParticles(events, snapshot.players, tier);
    this.updateAndDrawParticles(dt);

    // Track phase changes for the flash (before drawing so the change frame
    // already shows the flash)
    this.trackPhase(snapshot.phase);

    // --- Flash overlay (phase change) ---
    this.drawFlash(reduceFlashing);

    // FPS bookkeeping
    this.recordFrame(dt * 1000);
  }

  /** Resolve render size / transform. Shell calls this on window resize. */
  public resize(w: number, h: number): void {
    this.screenW = w;
    this.screenH = h;
    this.worldW = CONFIG.shaft.halfWidth * 2;
    this.worldH = CONFIG.shaft.floorY - CONFIG.darkness.startY;

    const margin = Math.min(Math.min(w, h) * 0.05, 64);
    const availW = Math.max(64, w - margin * 2);
    const availH = Math.max(64, h - margin * 2);

    let scale = Math.min(availW / this.worldW, availH / this.worldH);
    // Never upscale beyond 1:1 to keep pixel crispness on small canvases.
    scale = Math.min(scale, 1);

    this.offsetX = (w - this.worldW * scale) * 0.5;
    this.offsetY = (h - this.worldH * scale) * 0.5;

    // worldContainer maps world origin to screen:
    //   screenX = baseX + worldX * scale,   baseX = offsetX + halfWidth * scale
    //   screenY = baseY + worldY * scale,   baseY = offsetY - startY * scale
    this.baseX = this.offsetX + CONFIG.shaft.halfWidth * scale;
    this.baseY = this.offsetY - CONFIG.darkness.startY * scale;

    this.worldContainer.position.set(this.baseX, this.baseY);
    this.worldContainer.scale.set(scale, scale);
  }

  public dispose(): void {
    this.stage.removeChildren();
    this.flashOverlay.destroy({ children: true, texture: false });
    this.pickupsGraphics.destroy({ children: true, texture: false });
    this.particlesGraphics.destroy({ children: true, texture: false });
    this.playersGraphics.destroy({ children: true, texture: false });
    this.hazardsGlow.destroy({ children: true, texture: false });
    this.hazardsGraphics.destroy({ children: true, texture: false });
    this.darknessEdge.destroy({ children: true, texture: false });
    this.darknessFill.destroy({ children: true, texture: false });
    this.shaftGraphics.destroy({ children: true, texture: false });
    this.worldContainer.destroy({ children: true });
    this.bgGraphics.destroy({ children: true, texture: false });
  }

  /** Reset all render state for a new match (called on match start or restart). */
  public reset(): void {
    this.hitStopRemaining = 0;
    this.slowMoRemaining = 0;
    this.phaseFlashRemaining = 0;
    this.shakeMagnitude = 0;
    this.shakeTarget = 0;
    this.shakeSeed = 1;
    this.activeParticleCount = 0;
    this.lastPhase = null;
    // Reset all particles in the pool to dead state.
    this.particles.forEach((p) => {
      p.life = 0;
    });
  }

  /* ------------------------------------------------------------------ */
  /* Internal: timing & quality                                         */
  /* ------------------------------------------------------------------ */

private updateQuality(settings: Settings, dt: number): void {
    if (settings.quality !== 'auto') {
      const forced = settings.quality as TierName;
      if (this.tier !== forced) this.tier = forced;
      return;
    }

    this.degradeCheckTimer += dt;
    if (this.degradeCheckTimer < 0.5) return;
    this.degradeCheckTimer = 0;

    const fps = this.fpsValue;
    const degradeFps = CONFIG.quality.degradeFps;
    const targetFps = CONFIG.quality.targetFps;

    // Hysteresis margins to prevent tier oscillation at boundaries
    const degradeMargin = 3;
    const upgradeMargin = 3;

    if (fps < degradeFps - degradeMargin) {
      if (this.tier === 'high') this.tier = 'medium';
      else if (this.tier === 'medium') this.tier = 'low';
    } else if (fps > targetFps + upgradeMargin) {
      if (this.tier === 'low') this.tier = 'medium';
      else if (this.tier === 'medium') this.tier = 'high';
    }
  }

  private recordFrame(dtMs: number): void {
    this.frameTimes[this.frameIndex] = dtMs;
    this.frameIndex = (this.frameIndex + 1) % this.frameTimes.length;

    if (this.frameIndex % 60 === 0) {
      let sum = 0;
      for (let i = 0; i < this.frameTimes.length; i++) sum += this.frameTimes[i] ?? 0;
      const mean = sum / this.frameTimes.length;
      this.fpsValue = mean > 0 ? 1000 / mean : 60;
    }
  }

  /* ------------------------------------------------------------------ */
  /* Internal: shake                                                    */
  /* ------------------------------------------------------------------ */

  private applyEventShake(events: GameEvent[], reduceShake: boolean): void {
    const scale = reduceShake ? 0.25 : 1;
    for (let i = 0; i < events.length; i++) {
      const e = events[i];
      if (!e) continue;
      const int = e.intensity ?? 1;
      if (
        e.type === 'hit' ||
        e.type === 'counter' ||
        e.type === 'kick' ||
        (e.type === 'dash' && int > 1.5)
      ) {
        const add = CONFIG.effects.shakeOnHit * int * scale;
        this.shakeTarget = Math.max(this.shakeTarget, add);
        this.shakeMagnitude = Math.max(this.shakeMagnitude, add);
      }
    }
  }

  private decayShake(dt: number): void {
    const decay = CONFIG.effects.shakeDecay;
    this.shakeTarget = Math.max(0, this.shakeTarget - decay * dt);
    this.shakeMagnitude = lerp(
      this.shakeMagnitude,
      this.shakeTarget,
      1 - Math.exp(-decay * dt),
    );
    if (this.shakeMagnitude < 0.05) this.shakeMagnitude = 0;
  }

  private computeShakeOffset(): { x: number; y: number } {
    const m = this.shakeMagnitude;
    if (m <= 0) return { x: 0, y: 0 };
    this.shakeSeed = this.shakeSeed * 1103515245 + 12345;
    const r1 = ((this.shakeSeed >> 16) & 0x7fff) / 0x7fff;
    this.shakeSeed = this.shakeSeed * 1103515245 + 12345;
    const r2 = ((this.shakeSeed >> 16) & 0x7fff) / 0x7fff;
    return { x: (r1 - 0.5) * 2 * m, y: (r2 - 0.5) * 2 * m };
  }

  /* ------------------------------------------------------------------ */
  /* Internal: drawing helpers                                          */
  /* ------------------------------------------------------------------ */

  private drawBackground(): void {
    const g = this.bgGraphics;
    g.clear();
    g.rect(0, 0, this.screenW, this.screenH).fill(COLORS.bg);
  }

  private drawShaft(): void {
    const g = this.shaftGraphics;
    g.clear();
    const hw = CONFIG.shaft.halfWidth;
    const top = CONFIG.darkness.startY;
    const bottom = CONFIG.shaft.floorY;

    // Walls (left + right)
    g.rect(-hw, top, 12, bottom - top).fill(COLORS.wall);
    g.rect(hw - 12, top, 12, bottom - top).fill(COLORS.wall);

    // Floor
    g.rect(-hw, bottom - 10, this.worldW, 10).fill(COLORS.floor);

    // Neon rim
    g.rect(-hw, top, 2, bottom - top).fill(0x4a6fa5);
    g.rect(hw - 2, top, 2, bottom - top).fill(0x4a6fa5);
  }

  private drawDarkness(darknessY: number): void {
    const hw = CONFIG.shaft.halfWidth;
    const top = CONFIG.darkness.startY;

    // Curtain fill: everything above the leading edge is deep darkness.
    const curtainH = Math.max(0, darknessY - top);
    const g = this.darknessFill;
    g.clear();
    if (curtainH > 0) {
      g.rect(-hw, top, this.worldW, curtainH).fill(COLORS.darkness);
    }

    // Glowing leading edge line at y = darknessY
    const e = this.darknessEdge;
    e.clear();
    e.alpha = 1;
    e.moveTo(-hw, darknessY).lineTo(hw, darknessY).stroke({
      width: 4,
      color: COLORS.darknessGlow,
    });
    // Softer outer glow
    e.alpha = 0.45;
    e.moveTo(-hw, darknessY).lineTo(hw, darknessY).stroke({
      width: 12,
      color: COLORS.darknessGlow,
    });
    e.alpha = 1;
  }

  /* ------------------------------------------------------------------ */
  /* Internal: hazards per phase                                        */
  /* ------------------------------------------------------------------ */

  private drawHazards(snapshot: WorldSnapshot, reduceFlashing: boolean): void {
    const t = snapshot.t;
    const phase = snapshot.phase;
    const hw = CONFIG.shaft.halfWidth;
    const top = CONFIG.darkness.startY;
    const bottom = CONFIG.shaft.floorY;
    const period = CONFIG.phases.laserPeriod;

    const hg = this.hazardsGraphics;
    hg.clear();
    const hglow = this.hazardsGlow;
    hglow.clear();

    const blink = Math.sin((t * TAU) / period) > 0;

    if (phase === 'lasers') {
      const lanes = 6;
      for (let i = 0; i < lanes; i++) {
        const y = top + ((i + 1) / (lanes + 1)) * (bottom - top);
        const on = blink && Math.sin((t * TAU) / period + i) > -0.25;
        if (!on) continue;
        hg
          .rect(
            -hw,
            y - CONFIG.phases.laserWidth * 0.5,
            this.worldW,
            CONFIG.phases.laserWidth,
          )
          .fill(COLORS.laser);
        hglow.alpha = 0.5;
        hglow
          .rect(
            -hw,
            y - CONFIG.phases.laserWidth,
            this.worldW,
            CONFIG.phases.laserWidth * 2,
          )
          .fill(COLORS.laser);
        hglow.alpha = 1;
      }
    }

    if (phase === 'mirrors') {
      const bars = 3;
      for (let i = 0; i < bars; i++) {
        const cx = -hw + (i + 1) * (this.worldW / (bars + 1));
        const cy = top + (bottom - top) * 0.5 + Math.sin(t * 0.7 + i) * 60;
        const angle = t * CONFIG.phases.mirrorSpeed + i * (TAU / 3);
        this.drawRotatingBar(hg, hglow, cx, cy, angle, 110, 7, COLORS.mirror);
      }
    }

    if (phase === 'gravity') {
      const dir = snapshot.gravityDir;
      const arrowY = top + (bottom - top) * 0.25;
      this.drawGravityArrows(hg, -hw + 10, arrowY, dir);
      this.drawGravityArrows(hg, hw - 10, arrowY, dir);
    }

    if (phase === 'crumble') {
      const platforms = 4;
      for (let i = 0; i < platforms; i++) {
        const px = -hw + (i + 1) * (this.worldW / (platforms + 1));
        const py = bottom - 120 - (i % 2) * 90;
        const pw = 100;
        const ph = 12;
        const crumble = Math.sin(t * 6 + i) > 0.6;
        hg.rect(px - pw * 0.5, py - ph * 0.5, pw, ph).fill(COLORS.platform);
        if (crumble) {
          hglow.alpha = 0.5;
          hglow
            .rect(
              px - pw * 0.5 - 6,
              py - ph * 0.5 - 6,
              pw + 12,
              ph + 12,
            )
            .fill(COLORS.platform);
          hglow.alpha = 1;
        }
      }
    }

    if (phase === 'wind') {
      const streaks = 12;
      for (let i = 0; i < streaks; i++) {
        const x = -hw + (i / streaks) * this.worldW;
        const y = top + (((i * 0.7) + t * 0.5) % 1) * (bottom - top);
        const len = 24;
        const angle = -0.25;
        const x2 = x + Math.cos(angle) * len;
        const y2 = y + Math.sin(angle) * len;
        hglow.alpha = 0.35;
        hglow.moveTo(x, y).lineTo(x2, y2).stroke({
          width: 3,
          color: COLORS.wind,
        });
        hglow.alpha = 1;
      }
    }

    if (phase === 'blackout') {
      // Global dim vignette over the whole shaft.
      // Honor reduceFlashing by dimming the pulse amplitude.
      const basePulse = 0.12 + 0.08 * Math.sin(t * TAU * 1.5);
      const pulse = reduceFlashing ? basePulse * 0.5 : basePulse;
      hg.alpha = pulse;
      hg.rect(-hw, top, this.worldW, bottom - top).fill(0x000000);
      hg.alpha = 1;
    }
  }

  private drawRotatingBar(
    g: Graphics,
    glow: Graphics,
    cx: number,
    cy: number,
    angle: number,
    len: number,
    halfW: number,
    color: number,
  ): void {
    const dx = Math.cos(angle) * len;
    const dy = Math.sin(angle) * len;
    glow.alpha = 0.5;
    glow.moveTo(cx - dx, cy - dy).lineTo(cx + dx, cy + dy).stroke({
      width: halfW * 2,
      color,
    });
    glow.alpha = 1;
    g.moveTo(cx - dx * 0.6, cy - dy * 0.6).lineTo(cx + dx * 0.6, cy + dy * 0.6).stroke({
      width: halfW,
      color: 0xffffff,
    });
  }

  private drawGravityArrows(g: Graphics, x: number, y: number, dir: number): void {
    const s = dir > 0 ? 1 : -1;
    const h = 14;
    const w = 10;
    g.moveTo(x, y).lineTo(x, y + s * h).stroke({ width: 3, color: 0xffffff });
    g.moveTo(x - w * 0.5, y + s * h * 0.6).lineTo(x, y + s * h).stroke({
      width: 2,
      color: 0xffffff,
    });
    g.moveTo(x + w * 0.5, y + s * h * 0.6).lineTo(x, y + s * h).stroke({
      width: 2,
      color: 0xffffff,
    });
  }

  /* ------------------------------------------------------------------ */
  /* Internal: pickups                                                  */
  /* ------------------------------------------------------------------ */

  private drawPickups(pickups: WorldSnapshot['pickups']): void {
    const g = this.pickupsGraphics;
    g.clear();
    const now = performance.now();
    for (let i = 0; i < pickups.length; i++) {
      const p = pickups[i];
      if (!p) continue;
      const color = this.powerupColor(p.type);
      const size = 9 + Math.sin(p.id * 7 + now * 0.005) * 2;
      g.alpha = 0.9;
      this.drawDiamond(g, p.x, p.y, size, color);
      g.alpha = 0.45;
      this.drawDiamond(g, p.x, p.y, size * 1.6, color);
      g.alpha = 1;
    }
  }

  private powerupColor(type: PowerUpType): number {
    switch (type) {
      case 'chain':
        return COLORS.powerup;
      case 'blackhole':
        return 0x845ef0;
      case 'decoy':
        return 0xf15bb5;
      case 'timeshard':
        return 0x9efc1f;
      case 'mirror':
        return 0x7ad7ff;
    }
    return COLORS.powerup;
  }

  private drawDiamond(g: Graphics, x: number, y: number, size: number, color: number): void {
    g.moveTo(x, y - size).lineTo(x + size, y).lineTo(x, y + size).lineTo(x - size, y).lineTo(x, y - size);
    g.stroke({ width: 2, color });
    g.fill(color);
  }

  /* ------------------------------------------------------------------ */
  /* Internal: players                                                  */
  /* ------------------------------------------------------------------ */

  private drawPlayers(
    players: PlayerSnapshot[],
    localPlayerId: string,
    tier: Tier,
  ): void {
    const g = this.playersGraphics;
    g.clear();

    const baseR = CONFIG.player.baseRadius;
    const rPerLight = CONFIG.player.radiusPerLight;
    const now = performance.now();

    for (let i = 0; i < players.length; i++) {
      const p = players[i];
      if (!p) continue;
      const isLocal = p.id === localPlayerId;
      const color = COLORS.sparks[p.seat % COLORS.sparks.length];
      const r = baseR + p.light * rPerLight;
      const dash = p.dashT > 0;

      // Dash trail: connect last position to current while dashing.
      if (dash && tier.trailSamples > 0) {
        const lx = this.playerLastX[i] ?? 0;
        const ly = this.playerLastY[i] ?? 0;
        const d = dist(lx, ly, p.x, p.y);
        if (d > 0.5) {
          const steps = Math.min(tier.trailSamples, Math.ceil(d / 6));
          for (let s = 0; s < steps; s++) {
            const tt = s / Math.max(1, steps - 1);
            const tx = lerp(lx, p.x, tt);
            const ty = lerp(ly, p.y, tt);
            const a = 0.35 * (1 - tt);
            g.alpha = a;
            g.circle(tx, ty, r * (0.5 + 0.5 * tt)).fill(color);
          }
          g.alpha = 1;
        }
      }

      // Shadow form: dim purple ghost.
      if (p.shadow) {
        g.alpha = 0.35;
        g.circle(p.x, p.y, r * 1.15).fill(COLORS.shadow);
        g.alpha = 0.18;
        g.circle(p.x, p.y, r * 1.9).fill(COLORS.shadowGlow);
        g.alpha = 1;
      }

      // Combo aura ring (glowing).
      if (p.combo > 1) {
        const auraR = r + 10 + Math.sin(now * 0.006 + p.combo) * 4;
        const a = clamp(p.combo / CONFIG.combo.maxMultiplier, 0, 1);
        g.alpha = 0.25 * a;
        g.circle(p.x, p.y, auraR).fill(color);
        g.alpha = 0.55 * a;
        g.circle(p.x, p.y, auraR * 0.55).fill(color);
        g.alpha = 1;
      }

      // Power-up active pulse.
      if (p.powerup && p.powerupT > 0) {
        const pulse = 0.5 + 0.5 * Math.sin(now * 0.008);
        const pr = r + 14 + pulse * 6;
        g.alpha = 0.35 + 0.15 * pulse;
        g.circle(p.x, p.y, pr).fill(this.powerupColor(p.powerup));
        g.alpha = 1;
      }

      // Spark core + layered glow.
      const dashGlow = dash ? 1.6 : 1;
      g.alpha = 0.18 * dashGlow;
      g.circle(p.x, p.y, r * 2.2 * dashGlow).fill(color);
      g.alpha = 0.45 * dashGlow;
      g.circle(p.x, p.y, r * 1.25 * dashGlow).fill(color);
      g.alpha = 1;
      g.circle(p.x, p.y, r * 0.55).fill(0xffffff);

      // Local player highlight ring.
      if (isLocal) {
        g.alpha = 0.6;
        g.circle(p.x, p.y, r * 1.55).fill(0xffffff);
        g.alpha = 1;
      }

      // Remember last position for next frame's trail.
      this.playerLastX[i] = p.x;
      this.playerLastY[i] = p.y;
    }
  }

  /* ------------------------------------------------------------------ */
  /* Internal: particles                                                */
  /* ------------------------------------------------------------------ */

  private emitEventParticles(
    events: GameEvent[],
    players: PlayerSnapshot[],
    tier: Tier,
  ): void {
    for (let i = 0; i < events.length; i++) {
      const e = events[i];
      if (!e) continue;
      const x = e.x ?? 0;
      const y = e.y ?? 0;
      const int = e.intensity ?? 1;
      if (int <= 0) continue;

      let count = 0;
      let color = 0xffffff;
      let speed = 60;
      let life = tier.particleLife;

      switch (e.type) {
        case 'dash':
          color = 0xffffff;
          count = Math.min(8, Math.max(1, tier.maxParticles / 12));
          speed = 90;
          life = 0.3;
          break;
        case 'hit':
          color = 0xff2a4d;
          count = Math.min(14, Math.max(1, tier.maxParticles / 8));
          speed = 120;
          life = 0.45;
          break;
        case 'counter':
          color = 0xffe66d;
          count = Math.min(16, Math.max(1, tier.maxParticles / 8));
          speed = 140;
          life = 0.5;
          break;
        case 'kick':
          color = 0x00f5d4;
          count = Math.min(12, Math.max(1, tier.maxParticles / 10));
          speed = 110;
          life = 0.4;
          break;
        case 'nearmiss':
          color = 0x9efc1f;
          count = Math.min(6, Math.max(1, tier.maxParticles / 15));
          speed = 50;
          life = 0.35;
          break;
        case 'powerup':
          color = COLORS.powerup;
          count = Math.min(18, Math.max(1, tier.maxParticles / 6));
          speed = 100;
          life = 0.6;
          break;
        default:
          continue;
      }

      // Budget guard: don't emit more than remaining pool slots this frame.
      const budget = Math.max(0, tier.maxParticles - this.getActiveParticleCount());
      count = Math.min(count, budget);
      if (count <= 0) continue;

      // Dash: lay a short particle trail behind the dash direction using the
      // player's dash vector (dx/dy).
      if (e.type === 'dash') {
        const player = players.find((pl) => pl.id === e.playerId);
        const dirX = player ? -player.dx : 0;
        const dirY = player ? -player.dy : 0;
        const trailLen = 6;
        for (let c = 0; c < count; c++) {
          const p = this.particles.next();
          const tt = c / Math.max(1, trailLen - 1);
          p.x = x + dirX * tt * 40;
          p.y = y + dirY * tt * 40;
          p.vx = 0;
          p.vy = 0;
          p.life = life;
          p.maxLife = life;
          p.color = color;
          p.size = 3 * (1 - tt);
          p.alpha = 0.8 * (1 - tt);
        }
        this.activeParticleCount += count;
        continue;
      }

      for (let c = 0; c < count; c++) {
        const p = this.particles.next();
        const ang = Math.random() * TAU;
        const sp = speed * (0.4 + 0.6 * Math.random());
        p.x = x;
        p.y = y;
        p.vx = Math.cos(ang) * sp;
        p.vy = Math.sin(ang) * sp;
        p.life = life * (0.6 + 0.8 * Math.random());
        p.maxLife = p.life;
        p.color = color;
        p.size = 2.5 + Math.random() * 3;
        p.alpha = 0.9;
      }
      this.activeParticleCount += count;
    }
  }

  /** Track active particle count incrementally instead of scanning the ring each frame. */
  private getActiveParticleCount(): number {
    return this.activeParticleCount;
  }

private updateAndDrawParticles(dt: number): void {
    const g = this.particlesGraphics;
    g.clear();
    this.particles.forEach((item) => {
      const p = item;
      if (!p) return;
      p.life -= dt;
      if (p.life <= 0) {
        this.activeParticleCount--;
        return;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      const t = p.life / p.maxLife;
      g.alpha = p.alpha * t;
      g.circle(p.x, p.y, p.size * t).fill(p.color);
    });
    g.alpha = 1;
  }

  /* ------------------------------------------------------------------ */
  /* Internal: flash overlay                                            */
  /* ------------------------------------------------------------------ */

  private drawFlash(reduceFlashing: boolean): void {
    const g = this.flashOverlay;
    if (this.phaseFlashRemaining <= 0) {
      if (g.visible) {
        g.clear();
        g.visible = false;
      }
      return;
    }
    g.visible = true;
    g.clear();
    const baseA = reduceFlashing ? 0.15 : 0.45;
    const alpha = clamp(this.phaseFlashRemaining / 0.25, 0, 1) * baseA;
    g.rect(0, 0, this.screenW, this.screenH).fill({ color: 0xffffff, alpha });
  }

  /* ------------------------------------------------------------------ */
  /* Internal: phase change tracking                                    */
  /* ------------------------------------------------------------------ */

  private trackPhase(phase: ShaftPhase): void {
    if (phase !== this.lastPhase) {
      this.lastPhase = phase;
      this.phaseFlashRemaining = 0.25;
    }
  }
}
