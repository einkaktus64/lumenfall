import { CONFIG } from '../config';
import { Difficulty } from '../types';
import { Player } from './Player';
import { RNG } from '../util/rng';
import { clamp, dist, sign } from '../util/math';

/**
 * Read-only slice of World a bot can react to.
 * World satisfies this structurally, so Bot never imports World (no import cycle).
 */
export interface BotWorldView {
  darknessY: number;
  gravityDir: number;
  players: ReadonlyArray<Player>;
  pickups: ReadonlyArray<{ x: number; y: number }>;
  decoys: ReadonlyArray<{ x: number; y: number }>;
  time: number;
}

/** The intent surface a bot writes — identical to what a human input writes. */
export interface BotIntents {
  moveX: number;
  moveY: number;
  wantDash: boolean;
  dashX: number;
  dashY: number;
  wantWallKick: boolean;
  wantPowerUp: boolean;
  wantFastFall: boolean;
}

/**
 * Difficulty-scaled AI that drives a Player's intent fields.
 * All decisions flow through the seeded RNG so daily challenges stay
 * deterministic. Intents persist between decision ticks.
 */
export class Bot {
  private player: Player | null = null;
  private difficulty: Difficulty = 'easy';
  private rng: RNG | null = null;
  private view: BotWorldView | null = null;

  private decideTimer = 0;
  private decideInterval = 0;

  private moveX = 0;
  private moveY = 0;
  private wantDash = false;
  private dashX = 0;
  private dashY = 1;
  private wantWallKick = false;
  private wantPowerUp = false;
  private wantFastFall = false;

  attach(player: Player, difficulty: Difficulty, rng: RNG): void {
    this.detach();
    this.player = player;
    this.difficulty = difficulty;
    this.rng = rng;
    player.bot = this;
    this.decideInterval = this.reactionTime();
    this.decideTimer = this.rng.range(0, this.decideInterval);
    this.resetIntents();
  }

  detach(): void {
    if (this.player) {
      this.player.bot = null;
      this.player = null;
    }
    this.view = null;
    this.resetIntents();
  }

  /** Current difficulty. */
  getDifficulty(): Difficulty {
    return this.difficulty;
  }

  /** Last decided intents (copy). Mostly useful for tests and debug UI. */
  readIntents(): BotIntents {
    return {
      moveX: this.moveX,
      moveY: this.moveY,
      wantDash: this.wantDash,
      dashX: this.dashX,
      dashY: this.dashY,
      wantWallKick: this.wantWallKick,
      wantPowerUp: this.wantPowerUp,
      wantFastFall: this.wantFastFall,
    };
  }

  /**
   * Advance the bot one fixed tick. `world` is required only on the first
   * call; afterwards `decide(dt)` keeps using the last view passed in.
   * Intents are written onto `player` and consumed by World.applyActions.
   */
  decide(dt: number, world?: BotWorldView): void {
    if (world) this.view = world;
    const p = this.player;
    const w = this.view;
    const rng = this.rng;
    if (!p || !w || !rng) return;

    this.decideTimer += dt;
    while (this.decideTimer >= this.decideInterval) {
      this.decideTimer -= this.decideInterval;
      this.decideInterval = this.reactionTime() + rng.range(0, CONFIG.bots.reactionJitter);
      this.resetIntents();
      this.runDecision(p, w, rng);
    }
  }

  private resetIntents(): void {
    this.moveX = 0;
    this.moveY = 0;
    this.wantDash = false;
    this.dashX = 0;
    this.dashY = 1;
    this.wantWallKick = false;
    this.wantPowerUp = false;
    this.wantFastFall = false;
  }

  private runDecision(p: Player, w: BotWorldView, rng: RNG): void {
    const c = CONFIG.bots;
    const pl = CONFIG.player;
    const aggression = this.difficultyAggression();
    const caution = c.darknessAwareness * this.difficultyCaution();
    const jitter = (1 - aggression) * 0.6 + 0.04;

    const hw = CONFIG.shaft.halfWidth;
    const floor = CONFIG.shaft.floorY;
    const r = p.radius;
    const margin = p.y - w.darknessY;
    const dangerMargin = c.retreatMargin * caution;
    // Easy bots occasionally ignore danger and cut it close to the curtain.
    const retreating =
      margin < dangerMargin && rng.next() > c.dangerIgnore * (1 - aggression);

    // ---- target selection (rivals and decoys) ----
    const combat = this.selectCombatTarget(p, w);
    const rivalDist = combat ? combat.dist : Infinity;

    let tx = p.x;
    let ty = p.y;

    if (retreating) {
      // Get below the curtain and toward the shaft center; never move up into it.
      tx = 0;
      ty = clamp(w.darknessY + c.safeMargin, p.y, floor - r);
    } else {
      const pickup = this.nearestPickup(p, w);
      const pickupDist = pickup ? dist(p.x, p.y, pickup.x, pickup.y) : Infinity;
      const chaseLight =
        p.light < pl.maxLight && pickup && pickupDist < c.pickupChaseRange;
      const fight = combat && rivalDist < c.combatRange;

      if (chaseLight && (!fight || pickupDist < rivalDist * c.chaseRivalWeight)) {
        tx = pickup.x;
        ty = pickup.y;
      } else if (fight) {
        tx = combat.x;
        ty = combat.y;
      } else if (rng.chance(c.edgeGrindChance)) {
        tx = p.x >= 0 ? hw - r : -hw + r;
        ty = p.y;
      } else {
        tx = 0;
        ty = Math.min(floor - r, p.y + c.idleDriftDown);
      }
    }

    // ---- movement ----
    let mx = sign(tx - p.x);
    let my = sign(ty - p.y);
    mx = clamp(mx + rng.range(-jitter, jitter), -1, 1);
    my = clamp(my + rng.range(-jitter, jitter), -1, 1);
    if (retreating) my = 1;

    this.moveX = mx;
    this.moveY = my;

    // ---- dash ----
    const canDash =
      p.dashCooldown <= 0 && !p.shadow && p.light >= CONFIG.dash.cost + c.dashReserveLight;

    if (canDash && combat) {
      const dx = combat.x - p.x;
      const dy = combat.y - p.y;
      const d = Math.hypot(dx, dy) || 1;
      const dirX = dx / d;
      const dirY = dy / d;
      const ahead = dirX * mx + dirY * my > c.dashAlignMin;
      // Never dash up into the curtain unless already well clear of it.
      const safe = dirY >= 0 || margin > dangerMargin;
      if (rivalDist < c.dashRange && ahead && safe && rng.next() < aggression) {
        this.wantDash = true;
        this.dashX = dirX;
        this.dashY = dirY;
      }
    }
    if (!this.wantDash && canDash && retreating && margin < dangerMargin * 0.5) {
      // Cornered by the curtain: dash down toward the floor.
      if (rng.next() < aggression * 0.6 + 0.2) {
        this.wantDash = true;
        this.dashX = clamp(mx * 0.5, -1, 1);
        this.dashY = 1;
      }
    }
    if (!this.wantDash && canDash && p.combo > 0 && p.comboTimer < c.comboMaintainWindow) {
      // Keep the combo chain alive.
      if (rng.next() < aggression * 0.5) {
        this.wantDash = true;
        this.dashX = mx !== 0 ? mx : (rng.chance(0.5) ? 1 : -1);
        this.dashY = my !== 0 ? my : 1;
      }
    }

    // ---- wall kick ----
    if (!p.shadow && p.wallKickCooldown <= 0) {
      const nearWall =
        Math.abs(p.x) > hw - r - CONFIG.shaft.grindTolerance;
      const towardWall = nearWall && sign(p.x) !== 0 && mx * sign(p.x) > 0;
      const hangOut = nearWall && rng.chance(aggression * 0.5);
      if ((towardWall || hangOut) && rng.next() < aggression * 0.8 + 0.15) {
        this.wantWallKick = true;
      }
    }

    // ---- power-up ----
    if (p.powerup !== null && p.powerupT <= 0 && !p.shadow) {
      const rivalClose = combat && rivalDist < c.combatRange * 0.6;
      let chance = c.powerupUseChance * (0.5 + aggression);
      if (retreating || rivalClose) chance *= 1 + aggression;
      if (rng.next() < chance) this.wantPowerUp = true;
    }

    // ---- fast fall ----
    if (
      !p.shadow &&
      !retreating &&
      my > 0 &&
      margin > dangerMargin * 1.5 &&
      p.y < floor - r - c.safeFloorBuffer
    ) {
      if (rng.next() < aggression * 0.6 + 0.1) this.wantFastFall = true;
    }
  }

  /** Pick the best combat target among real rivals and decoys.
   * Decoys have their distance inflated by a difficulty-based penalty, so
   * easy bots are fooled most readily and hard bots see through them. */
  private selectCombatTarget(
    p: Player,
    w: BotWorldView,
  ): { x: number; y: number; dist: number } | null {
    let best: { x: number; y: number; dist: number } | null = null;
    const consider = (x: number, y: number, d: number): void => {
      if (best === null || d < best.dist) best = { x, y, dist: d };
    };
    for (const other of w.players) {
      if (other === p || other.shadow) continue;
      consider(other.x, other.y, dist(p.x, p.y, other.x, other.y));
    }
    const penalty = this.decoyPenalty();
    for (const d of w.decoys) {
      consider(d.x, d.y, dist(p.x, p.y, d.x, d.y) * penalty);
    }
    return best;
  }

  /** Distance inflation applied to decoys when bots pick a target.
   * 1.0 = fully fooled; higher = more likely to ignore the decoy. */
  private decoyPenalty(): number {
    switch (this.difficulty) {
      case 'easy':
        return 1.0;
      case 'medium':
        return 1.75;
      case 'hard':
        return 2.5;
    }
  }

  private nearestPickup(
    p: Player,
    w: BotWorldView,
  ): { x: number; y: number } | null {
    let best: { x: number; y: number } | null = null;
    let bestD = Infinity;
    for (const pk of w.pickups) {
      const d = dist(p.x, p.y, pk.x, pk.y);
      if (d < bestD) {
        bestD = d;
        best = pk;
      }
    }
    return best;
  }

  private reactionTime(): number {
    switch (this.difficulty) {
      case 'easy':
        return CONFIG.bots.reactionEasy;
      case 'medium':
        return CONFIG.bots.reactionMedium;
      case 'hard':
        return CONFIG.bots.reactionHard;
    }
  }

  private difficultyAggression(): number {
    switch (this.difficulty) {
      case 'easy':
        return CONFIG.bots.aggressionEasy;
      case 'medium':
        return CONFIG.bots.aggressionMedium;
      case 'hard':
        return CONFIG.bots.aggressionHard;
    }
  }

  /** How large a safety margin the bot keeps above the darkness (0..1+). */
  private difficultyCaution(): number {
    switch (this.difficulty) {
      case 'easy':
        return 0.7;
      case 'medium':
        return 1;
      case 'hard':
        return 1.25;
    }
  }
}
