import { CONFIG } from '../config';
import { PowerUpType, POWERUP_TYPES, ShaftPhase, WorldSnapshot } from '../types';
import { PHASE_ORDER } from '../types';
import { Player } from './Player';
import { RNG } from '../util/rng';
import { clamp, dist } from '../util/math';

/** A power-up pickup sitting on the field. */
export interface Pickup {
  id: number;
  type: PowerUpType;
  x: number;
  y: number;
  age: number;
}

/** Events emitted each tick for the audio / effects / UI layers to consume. */
export interface GameEvent {
  type:
    | 'dash'
    | 'hit'
    | 'counter'
    | 'kick'
    | 'nearmiss'
    | 'grind'
    | 'shadow'
    | 'revive'
    | 'powerup'
    | 'phase'
    | 'warn'
    | 'flip'
    | 'end';
  x?: number;
  y?: number;
  intensity?: number;
  playerId?: string;
  phase?: ShaftPhase;
}

export interface WorldOptions {
  seed: number;
  /** Whether this world is the authoritative host (owns hazards/powerups). */
  authoritative: boolean;
}

export class World {
  readonly players: Player[] = [];
  readonly pickups: Pickup[] = [];
  readonly events: GameEvent[] = [];

  time = 0;
  darknessY = CONFIG.darkness.startY;
  gravityDir = 1;
  windX = 0;

  phase: ShaftPhase = 'lasers';
  phaseT = CONFIG.phases.duration;
  phaseIndex = 0;
  warned = false;
  blackout = false;
  over = false;

  private rng: RNG;
  private pickupSeq = 0;
  private pickupTimer = CONFIG.powerups.spawnInterval;
  private opts: WorldOptions;

  // hazard state (rebuilt per phase)
  private lasers: { y: number; phase: number }[] = [];
  private mirrors: { angle: number; y: number }[] = [];
  private platforms: { x: number; y: number; w: number; life: number }[] = [];
  private flipTimer = 0;

  // Active power-up zones / auras. Bounded: entries expire on their timers and
  // spawns are rate-limited by the one-slot pickup/hold rule, so these arrays
  // can never grow without bound.
  blackHoles: { x: number; y: number; life: number; ownerId: string }[] = [];
  decoys: { x: number; y: number; life: number }[] = [];
  /** Set once the first dash-steal knockout has converted a player to shadow. */
  private firstBloodAwarded = false;

  constructor(opts: WorldOptions) {
    this.opts = opts;
    this.rng = new RNG(opts.seed);
  }

  addPlayer(p: Player): void {
    // Spread players across the shaft width and stagger their heights.
    const n = this.players.length + 1;
    const span = CONFIG.shaft.halfWidth * 2;
    p.x = -CONFIG.shaft.halfWidth + (span * n) / (CONFIG.sim.maxPlayers + 1);
    p.y = CONFIG.shaft.floorY - 120 - this.rng.range(0, 80);
    p.vx = 0;
    p.vy = 0;
    this.players.push(p);
  }

  removePlayer(id: string): void {
    const i = this.players.findIndex((p) => p.id === id);
    if (i >= 0) this.players.splice(i, 1);
  }

  get elapsed(): number {
    return this.time;
  }

  get remaining(): number {
    return Math.max(0, CONFIG.sim.matchSeconds - this.time);
  }

  /** Main fixed-timestep simulation step. */
  tick(dt: number): void {
    if (this.over) return;
    this.time += dt;

    this.updateDarkness(dt);
    this.updatePhase(dt);
    this.updateHazards(dt);

    for (const p of this.players) {
      if (p.isBot && p.bot) p.bot.decide(dt, this);
      this.applyActions(p);
      p.integrate(dt, this.gravityDir, this.windX);
      this.resolveBounds(p);
      this.resolveHazards(p);
      this.drainLight(p, dt);
      p.tickCombo(dt);
      this.scorePlayer(p, dt);
      this.updateShadow(p, dt);
    }

    this.resolveCombat();
    this.resolvePickupCollision();
    this.updatePickups(dt);
    this.updateBlackHoles(dt);
    this.updateDecoys(dt);

    if (this.time >= CONFIG.sim.matchSeconds) this.endMatch();
  }

  private updateDarkness(dt: number): void {
    const d = CONFIG.darkness;
    let speed = d.speed + d.acceleration * this.time;
    if (this.blackout) speed *= d.blackoutMultiplier;
    this.darknessY = Math.min(CONFIG.shaft.floorY, this.darknessY + speed * dt);
  }

  private updatePhase(dt: number): void {
    const dur = CONFIG.phases.duration;
    const idx = Math.floor(this.time / dur);
    const isBlackout = idx >= PHASE_ORDER.length;
    const target: ShaftPhase = isBlackout
      ? 'blackout'
      : (PHASE_ORDER[idx % PHASE_ORDER.length] as ShaftPhase);

    if (target !== this.phase) {
      this.phase = target;
      this.blackout = isBlackout;
      this.warned = false;
      this.flipTimer = CONFIG.phases.gravityFlipInterval;
      if (target !== 'gravity') this.gravityDir = 1;
      this.rebuildHazards();
      this.events.push({ type: 'phase', phase: target });
    }

    const nextBoundary = isBlackout ? CONFIG.sim.matchSeconds : (idx + 1) * dur;
    this.phaseT = Math.max(0, nextBoundary - this.time);

    if (!this.warned && this.phaseT <= CONFIG.phases.warning) {
      this.warned = true;
      const upcoming: ShaftPhase = isBlackout
        ? 'blackout'
        : (PHASE_ORDER[(idx + 1) % PHASE_ORDER.length] as ShaftPhase);
      this.events.push({ type: 'warn', phase: upcoming });
    }

    if (this.phase === 'gravity') {
      this.flipTimer -= dt;
      if (this.flipTimer <= 0) {
        this.flipTimer = CONFIG.phases.gravityFlipInterval;
        this.gravityDir *= -1;
        this.events.push({ type: 'flip' });
      }
    }

    this.windX = this.phase === 'wind' ? Math.sin(this.time * 0.7) * CONFIG.phases.windAccel : 0;
  }

  private rebuildHazards(): void {
    this.lasers = [];
    this.mirrors = [];
    this.platforms = [];
    const top = CONFIG.darkness.startY;
    const floor = CONFIG.shaft.floorY;
    const mid = (top + floor) / 2;

    if (this.phase === 'lasers') {
      for (let i = 0; i < 3; i++) {
        const y = top + ((floor - top) * (i + 1)) / 4;
        this.lasers.push({ y, phase: this.rng.range(0, Math.PI * 2) });
      }
    } else if (this.phase === 'mirrors') {
      this.mirrors.push({ angle: 0, y: mid - 90 });
      this.mirrors.push({ angle: Math.PI / 2, y: mid + 90 });
    } else if (this.phase === 'crumble') {
      for (let i = 0; i < 3; i++) this.spawnPlatform(mid);
    }
  }

  private spawnPlatform(mid: number): void {
    const hw = CONFIG.shaft.halfWidth;
    this.platforms.push({
      x: this.rng.range(-hw + 50, hw - 50),
      y: mid + this.rng.range(-120, 120),
      w: this.rng.range(70, 130),
      life: CONFIG.phases.crumbleLifetime,
    });
  }

  private updateHazards(dt: number): void {
    const mid = (CONFIG.darkness.startY + CONFIG.shaft.floorY) / 2;
    for (const m of this.mirrors) m.angle += CONFIG.phases.mirrorSpeed * dt;
    // Crumble platforms expire and respawn; remove dead ones so they don't
    // stack-spawn replacements every tick.
    for (let i = this.platforms.length - 1; i >= 0; i--) {
      const p = this.platforms[i];
      if (!p) continue;
      p.life -= dt;
      if (p.life <= 0) {
        this.platforms.splice(i, 1);
        this.spawnPlatform(mid);
      }
    }
  }

  private updatePickups(dt: number): void {
    // Only the authoritative host spawns power-ups.
    if (!this.opts.authoritative) return;
    this.pickupTimer -= dt;
    while (this.pickupTimer <= 0) {
      this.pickupTimer += CONFIG.powerups.spawnInterval;
      if (this.pickups.length < CONFIG.powerups.maxActive) this.spawnPickup();
    }
  }

  private spawnPickup(): void {
    const hw = CONFIG.shaft.halfWidth;
    const top = CONFIG.darkness.startY;
    const floor = CONFIG.shaft.floorY;
    this.pickups.push({
      id: this.pickupSeq++,
      type: this.rng.pick(POWERUP_TYPES),
      x: this.rng.range(-hw, hw),
      y: this.rng.range(top, floor),
      age: 0,
    });
  }

  /** Laser + platform collisions for one player. */
  private resolveHazards(p: Player): void {
    if (p.shadow) return;
    const lw = CONFIG.phases.laserWidth;
    for (const laser of this.lasers) {
      // Blink: on when sin(...) > 0.
      const on = Math.sin(this.time * (Math.PI * 2 / CONFIG.phases.laserPeriod) + laser.phase) > 0;
      if (!on) continue;
      if (Math.abs(p.y - laser.y) < lw / 2 + p.radius) {
        p.gainLight(-8 * (1 / CONFIG.sim.tickRate));
        this.events.push({ type: 'hit', x: p.x, y: laser.y, intensity: 0.4, playerId: p.id });
      }
    }
    for (const plat of this.platforms) {
      // Bounce off the top of a platform when falling onto it.
      if (p.vy > 0 && Math.abs(p.y - plat.y) < p.radius + 6 && Math.abs(p.x - plat.x) < plat.w / 2 + p.radius) {
        p.vy = -Math.abs(p.vy) * CONFIG.player.bounce;
        p.y = plat.y - p.radius - 6;
        p.chainAction();
        this.events.push({ type: 'kick', x: p.x, y: plat.y, intensity: 0.5, playerId: p.id });
      }
    }
  }

  /** Consume edge-triggered input actions for one player. */
  private applyActions(p: Player): void {
    p.fastFall = p.wantFastFall;

    if (p.wantDash && p.dashCooldown <= 0 && !p.shadow && p.light >= CONFIG.dash.cost) {
      p.spendLight(CONFIG.dash.cost);
      p.dashT = CONFIG.dash.activeDuration;
      p.dashDx = p.wantDashX;
      p.dashDy = p.wantDashY;
      p.dashCooldown = CONFIG.dash.cooldown;
      p.dashStartedAt = this.time;
      p.chainAction();
      this.events.push({ type: 'dash', x: p.x, y: p.y, playerId: p.id });
    }
    p.wantDash = false;

    if (p.wantWallKick && p.wallKickCooldown <= 0 && !p.shadow) {
      const hw = CONFIG.shaft.halfWidth;
      if (Math.abs(p.x) > hw - p.radius - CONFIG.shaft.grindTolerance) {
        const side = Math.sign(p.x) || 1;
        p.vx = -side * CONFIG.player.wallKickImpulse;
        p.vy = -this.gravityDir * CONFIG.player.wallKickImpulse * 0.5;
        p.wallKickCooldown = CONFIG.player.wallKickCooldown;
        p.kickChain++;
        p.chainAction();
        p.gainLight(CONFIG.light.wallKickChain);
        this.events.push({ type: 'kick', x: p.x, y: p.y, intensity: 0.6, playerId: p.id });
      }
    }
    p.wantWallKick = false;

    if (p.wantPowerUp && p.powerup !== null && p.powerupT <= 0 && !p.shadow) {
      this.usePowerUp(p);
    }
    p.wantPowerUp = false;
  }

  /** Grant a held power-up to the player (starts its effect lifetime). */
  private usePowerUp(p: Player): void {
    if (p.powerup === null || p.shadow) return;
    const type = p.powerup;
    // Mirror shield lasts its own config duration; everything else uses the
    // generic power-up lifetime.
    p.powerupT = type === 'mirror' ? CONFIG.powerups.shieldDuration : CONFIG.powerups.duration;
    p.chainAction();
    this.events.push({
      type: 'powerup',
      x: p.x,
      y: p.y,
      intensity: 0.8,
      playerId: p.id,
    });

    if (type === 'chain') this.activateChain(p);
    else if (type === 'blackhole') this.spawnBlackHole(p);
    else if (type === 'timeshard') this.activateTimeShard(p);
    else if (type === 'decoy') this.spawnDecoy(p);
    // 'mirror' is a passive shield: active while powerupT > 0, consumed on
    // the first reflected dash (see applyDashHit).
  }

  /** Chain lightning: zap the nearest rival(s), stealing light each hop. */
  private activateChain(attacker: Player): void {
    const light = CONFIG.powerups.chainLight;
    const jumps = CONFIG.powerups.chainJumps;
    const zapped: Player[] = [];
    let current: Player | null = attacker;
    for (let hop = 0; hop < jumps; hop++) {
      let target: Player | null = null;
      let bestD = Infinity;
      for (const other of this.players) {
        if (other === current || other === attacker || other.shadow) continue;
        if (zapped.includes(other)) continue;
        const d = dist(current.x, current.y, other.x, other.y);
        if (d < bestD) {
          bestD = d;
          target = other;
        }
      }
      if (!target) break;
      zapped.push(target);
      const stole = Math.min(light, target.light);
      target.gainLight(-stole);
      attacker.gainLight(stole);
      target.chainAction();
      this.events.push({
        type: 'hit',
        x: target.x,
        y: target.y,
        intensity: 0.6,
        playerId: attacker.id,
      });
      if (target.light <= 0) this.makeShadow(target); // chain KO, not first blood
      current = target;
    }
    attacker.chainAction();
  }

  /** Black hole: a stationary pull zone that drags players and light to the caster. */
  private spawnBlackHole(p: Player): void {
    this.blackHoles.push({
      x: p.x,
      y: p.y,
      life: CONFIG.powerups.duration,
      ownerId: p.id,
    });
  }

  private updateBlackHoles(dt: number): void {
    const radius = CONFIG.powerups.blackHoleRadius;
    const pull = 70; // px/s toward the hole center
    const drain = 2; // light/s siphoned from dragged players
    for (let i = this.blackHoles.length - 1; i >= 0; i--) {
      const bh = this.blackHoles[i];
      if (!bh) continue;
      bh.life -= dt;
      if (bh.life <= 0) {
        this.blackHoles.splice(i, 1);
        continue;
      }
      const owner = this.players.find((pl) => pl.id === bh.ownerId);
      for (const p of this.players) {
        if (p === owner || p.shadow) continue;
        const dx = bh.x - p.x;
        const dy = bh.y - p.y;
        const len = Math.hypot(dx, dy) || 1;
        if (len < radius) {
          p.x += (dx / len) * pull * dt;
          p.y += (dy / len) * pull * dt;
          const took = Math.min(drain * dt, p.light);
          if (took > 0) {
            p.gainLight(-took);
            if (owner) owner.gainLight(took);
            if (p.light <= 0) this.makeShadow(p);
          }
        }
      }
    }
  }

  /** Decoy: a fake spark that bots may mistake for a rival. */
  private spawnDecoy(p: Player): void {
    this.decoys.push({ x: p.x, y: p.y, life: CONFIG.powerups.duration });
  }

  private updateDecoys(dt: number): void {
    for (let i = this.decoys.length - 1; i >= 0; i--) {
      const d = this.decoys[i];
      if (!d) continue;
      d.life -= dt;
      if (d.life <= 0) this.decoys.splice(i, 1);
    }
  }

  /** Time shard: applied directly to victims in activateTimeShard. */
  private activateTimeShard(p: Player): void {
    for (const other of this.players) {
      if (other === p || other.shadow) continue;
      other.slowT = CONFIG.powerups.duration;
    }
  }

  /** Players collect power-up pickups on contact, filling their one slot. */
  private resolvePickupCollision(): void {
    for (let i = this.pickups.length - 1; i >= 0; i--) {
      const pk = this.pickups[i];
      if (!pk) continue;
      for (const p of this.players) {
        if (p.shadow || p.powerup !== null) continue;
        if (dist(p.x, p.y, pk.x, pk.y) < p.radius + CONFIG.player.baseRadius) {
          p.powerup = pk.type;
          p.powerupT = 0; // held, not yet active until used
          this.pickups.splice(i, 1);
          this.events.push({
            type: 'powerup',
            x: pk.x,
            y: pk.y,
            intensity: 0.6,
            playerId: p.id,
          });
          break;
        }
      }
    }
  }

  /** Dash vs dash combat: counters within the window, otherwise light steal + refund. */
  private resolveCombat(): void {
    const dash = CONFIG.dash;
    const bounce = CONFIG.player.bounce;
    const players = this.players;
    const now = this.time;
    for (let i = 0; i < players.length; i++) {
      const a = players[i];
      if (!a || a.shadow) continue;
      const aDash = a.dashT > 0;
      for (let j = i + 1; j < players.length; j++) {
        const b = players[j];
        if (!b || b === a || b.shadow) continue;
        if (dist(a.x, a.y, b.x, b.y) > a.radius + b.radius) continue;

        const bDash = b.dashT > 0;
        if (!aDash && !bDash) continue;
        if (aDash && bDash) {
          const counter =
            Math.abs(a.dashStartedAt - b.dashStartedAt) <= dash.counterWindow;
          if (counter) {
            // Mutual counter: reflect both dashers, no light changes.
            a.vx = -a.vx * bounce;
            a.vy = -a.vy * bounce;
            b.vx = -b.vx * bounce;
            b.vy = -b.vy * bounce;
            a.chainAction();
            b.chainAction();
            this.events.push({
              type: 'counter',
              x: a.x,
              y: a.y,
              intensity: 0.9,
              playerId: a.id,
            });
            continue;
          }
        }
        if (aDash) this.applyDashHit(a, b, now);
        else if (bDash) this.applyDashHit(b, a, now);
      }
    }
  }

  private applyDashHit(attacker: Player, target: Player, now: number): void {
    const dash = CONFIG.dash;
    const bounce = CONFIG.player.bounce;

    // Mirror shield: reflects the next rival dash that hits the bearer, once.
    // Counter-window behavior: bounce the attacker back, no light changes.
    if (target.powerup === 'mirror' && target.powerupT > 0) {
      target.powerup = null;
      target.powerupT = 0;
      attacker.vx = -attacker.vx * bounce;
      attacker.vy = -attacker.vy * bounce;
      attacker.chainAction();
      target.chainAction();
      this.events.push({
        type: 'counter',
        x: target.x,
        y: target.y,
        intensity: 0.9,
        playerId: target.id,
      });
      return;
    }

    const stole = Math.min(dash.stealOnHit, target.light);
    target.gainLight(-stole);
    attacker.gainLight(dash.refundOnHit);
    attacker.chainAction();
    target.hitByDashAt = now;
    this.events.push({
      type: 'hit',
      x: attacker.x,
      y: attacker.y,
      intensity: 0.8,
      playerId: attacker.id,
    });
    if (target.light <= 0) {
      this.makeShadow(target);
      // First blood: the first dash-steal knockout of the match.
      if (!this.firstBloodAwarded) {
        this.firstBloodAwarded = true;
        attacker.firstBlood = true;
      }
    }
  }

  /** Walls, floor, darkness and edge-grinding for one player. */
  private resolveBounds(p: Player): void {
    const hw = CONFIG.shaft.halfWidth;
    const floor = CONFIG.shaft.floorY;
    const r = p.radius;

    if (p.x - r < -hw) {
      p.x = -hw + r;
      p.vx = Math.abs(p.vx) * CONFIG.player.bounce;
    } else if (p.x + r > hw) {
      p.x = hw - r;
      p.vx = -Math.abs(p.vx) * CONFIG.player.bounce;
    }

    if (p.y + r > floor) {
      p.y = floor - r;
      p.vy = -Math.abs(p.vy) * CONFIG.player.bounce;
      if (Math.abs(p.vy) < 40) p.vy = -60;
    }

    if (!p.shadow && p.y - r < this.darknessY) this.makeShadow(p);

    // Edge grinding: hugging a wall slowly grants light.
    if (!p.shadow && Math.abs(p.x) > hw - r - CONFIG.shaft.grindTolerance) {
      p.gainLight(CONFIG.light.edgeGrindPerSecond * (1 / CONFIG.sim.tickRate));
    }
  }

  private drainLight(p: Player, dt: number): void {
    if (p.shadow) return;
    p.gainLight(-CONFIG.player.drainPerSecond * dt);
    if (p.light <= 0) this.makeShadow(p);
  }

  private scorePlayer(p: Player, dt: number): void {
    if (p.shadow) return;
    p.score += p.multiplier * 8 * dt;
  }

  private makeShadow(p: Player): void {
    if (p.shadow) return;
    p.shadow = true;
    p.revive = 0;
    p.light = 0;
    p.combo = 0;
    p.powerup = null;
    p.powerupT = 0;
    p.dashT = 0;
    this.events.push({ type: 'shadow', x: p.x, y: p.y, playerId: p.id });
  }

  private revivePlayer(p: Player): void {
    p.shadow = false;
    p.light = CONFIG.light.shadowSteal;
    p.revive = 0;
    p.vy = -60;
    p.y = Math.max(p.y, this.darknessY + 30);
    this.events.push({ type: 'revive', x: p.x, y: p.y, playerId: p.id });
  }

  /** Shadows drift toward rich players, sabotage them, and revive by stealing. */
  private updateShadow(p: Player, dt: number): void {
    if (!p.shadow) return;
    const hw = CONFIG.shaft.halfWidth;
    let target: Player | null = null;
    let bestLight = -1;
    for (const other of this.players) {
      if (other === p || other.shadow) continue;
      const d = dist(p.x, p.y, other.x, other.y);
      if (d < 220 && other.light > bestLight) {
        bestLight = other.light;
        target = other;
      }
    }

    if (target) {
      const dx = target.x - p.x;
      const dy = target.y - p.y;
      const len = Math.hypot(dx, dy) || 1;
      p.x += (dx / len) * 70 * dt;
      p.y += (dy / len) * 70 * dt;
      target.gainLight(-CONFIG.light.shadowSabotagePerSecond * dt);
      p.revive += CONFIG.light.shadowSabotagePerSecond * dt * 0.6;
    } else {
      p.y += 40 * dt;
      p.revive += 3 * dt;
    }

    p.x = clamp(p.x, -hw, hw);
    p.y = clamp(p.y, this.darknessY, CONFIG.shaft.floorY);

    if (p.revive >= CONFIG.light.shadowSteal) this.revivePlayer(p);
  }

  private endMatch(): void {
    this.over = true;
    this.events.push({ type: 'end' });
  }

  snapshot(): WorldSnapshot {
    return {
      t: this.time,
      darknessY: this.darknessY,
      phase: this.phase,
      phaseT: this.phaseT,
      gravityDir: this.gravityDir,
      players: this.players.map((p) => p.toSnapshot()),
      pickups: this.pickups.map((pk) => ({ id: pk.id, type: pk.type, x: pk.x, y: pk.y })),
      elapsed: this.time,
      over: this.over,
    };
  }
}