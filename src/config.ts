/**
 * Lumenfall — single source of truth for every tuning value.
 * Nothing in the game hard-codes a magic number that isn't defined here.
 */

export interface Config {
  sim: {
    /** Fixed simulation rate in Hz. Rendering is decoupled from this. */
    tickRate: number;
    /** Match length in seconds. */
    matchSeconds: number;
    /** Max simultaneous players (humans + bots). */
    maxPlayers: number;
    /** Minimum players to start a match. */
    minPlayers: number;
  };

  player: {
    startLight: number;
    maxLight: number;
    /** Light drained per second (baseline). */
    drainPerSecond: number;
    /** Radius (px) of a spark at startLight. */
    baseRadius: number;
    /** Extra radius per point of light. */
    radiusPerLight: number;
    /** Horizontal move speed (px/s) at startLight. */
    baseMoveSpeed: number;
    /** Extra horizontal speed per point of light. */
    speedPerLight: number;
    /** Gravity acceleration (px/s^2). */
    gravity: number;
    /** Max downward fall speed (px/s). */
    maxFallSpeed: number;
    /** Fast-fall multiplier on gravity + fall speed. */
    fastFallMultiplier: number;
    /** Bounce restitution off floor / walls. */
    bounce: number;
    /** Cooldown between wall-kicks (s). */
    wallKickCooldown: number;
    /** Impulse applied by a wall-kick (px/s). */
    wallKickImpulse: number;
  };

  dash: {
    /** Light cost to dash. */
    cost: number;
    /** Dash impulse (px/s). */
    impulse: number;
    /** Dash active window (s). */
    activeDuration: number;
    /** Dash cooldown (s). */
    cooldown: number;
    /** Counter window (s): dashing into an attack within this reflects it. */
    counterWindow: number;
    /** Light refunded when a dash hit lands on a rival. */
    refundOnHit: number;
    /** Light stolen from a rival on a dash hit. */
    stealOnHit: number;
  };

  combo: {
    /** Window (s) to keep a chain alive. */
    window: number;
    /** Max combo multiplier. */
    maxMultiplier: number;
    /** Light granted per combo step. */
    lightPerStep: number;
  };

  light: {
    /** Light granted for a near-miss (passing close to a rival). */
    nearMiss: number;
    /** Light granted per second of edge grinding (hugging a wall). */
    edgeGrindPerSecond: number;
    /** Light granted per wall-kick in a chain. */
    wallKickChain: number;
    /** Light a shadow steals when it revives. */
    shadowSteal: number;
    /** Light a shadow drains from a target while sabotaging. */
    shadowSabotagePerSecond: number;
  };

  darkness: {
    /** Y position (px from top) where darkness starts. */
    startY: number;
    /** Descent speed (px/s). */
    speed: number;
    /** Extra acceleration per second (px/s^2). */
    acceleration: number;
    /** Final-30s "Blackout" extra speed multiplier. */
    blackoutMultiplier: number;
  };

  shaft: {
    /** Half-width of the playable shaft (px). Walls sit at ±this. */
    halfWidth: number;
    /** Floor Y (px). Players bounce here. */
    floorY: number;
    /** Edge-grind tolerance (px) to count as grinding a wall. */
    grindTolerance: number;
  };

  phases: {
    /** Seconds each shaft phase lasts. */
    duration: number;
    /** Warning lead time (s) before a phase change. */
    warning: number;
    /** The final phase ("Blackout") length (s). */
    blackout: number;
    /** Laser: beam width (px). */
    laserWidth: number;
    /** Laser: sweep period (s). */
    laserPeriod: number;
    /** Mirror: rotation speed (rad/s). */
    mirrorSpeed: number;
    /** Gravity flip: interval (s) between flips. */
    gravityFlipInterval: number;
    /** Crumble: platform lifetime (s). */
    crumbleLifetime: number;
    /** Wind: horizontal wind acceleration (px/s^2). */
    windAccel: number;
  };

  powerups: {
    /** Seconds a power-up lasts when active. */
    duration: number;
    /** Seconds between power-up spawns. */
    spawnInterval: number;
    /** Max power-ups present at once. */
    maxActive: number;
    /** Chain lightning: jumps. */
    chainJumps: number;
    /** Chain lightning: damage/refund light. */
    chainLight: number;
    /** Black hole: pull radius (px). */
    blackHoleRadius: number;
    /** Time shard: slow multiplier on others. */
    timeSlow: number;
    /** Mirror shield: reflect duration (s). */
    shieldDuration: number;
  };

  bots: {
    /** Reaction delay (s) by difficulty. */
    reactionEasy: number;
    reactionMedium: number;
    reactionHard: number;
    /** Dash aggression (0..1) by difficulty. */
    aggressionEasy: number;
    aggressionMedium: number;
    aggressionHard: number;
    /** How well a bot avoids darkness (0..1). */
    darknessAwareness: number;
    /** Light reserve a bot refuses to dash below. */
    dashReserveLight: number;
    /** Min alignment (dot) with a rival to commit to a dash at them. */
    dashAlignMin: number;
    /** Max range (px) to dash at a rival. */
    dashRange: number;
    /** Margin (px) above the darkness leading edge before retreating downward. */
    retreatMargin: number;
    /** Ideal buffer (px) below the darkness leading edge when retreating. */
    safeMargin: number;
    /** Base chance per decision to use a held power-up. */
    powerupUseChance: number;
    /** Base chance per decision to hug a wall for edge-grind light. */
    edgeGrindChance: number;
    /** Max range (px) to chase a light pickup. */
    pickupChaseRange: number;
    /** Max range (px) to treat a rival as a combat target. */
    combatRange: number;
    /** Chance a bot ignores the darkness retreat (easy "yolo" factor base). */
    dangerIgnore: number;
    /** When a pickup is this fraction of rival distance, prefer the pickup. */
    chaseRivalWeight: number;
    /** Idle drift target offset below the bot (px). */
    idleDriftDown: number;
    /** Combo timer (s) below which a bot acts to keep the chain alive. */
    comboMaintainWindow: number;
    /** Extra floor buffer (px) before fast-falling. */
    safeFloorBuffer: number;
    /** Jitter (s) added to each reaction interval. */
    reactionJitter: number;
  };

  effects: {
    /** Screen shake magnitude on hits (px). */
    shakeOnHit: number;
    /** Screen shake decay (per second). */
    shakeDecay: number;
    /** Hit-stop freeze (s) on a strong hit. */
    hitStop: number;
    /** Slow-mo time scale on the final kill. */
    slowMoScale: number;
    /** Slow-mo duration (s). */
    slowMoDuration: number;
    /** Particle trail length (samples). */
    trailLength: number;
    /** Max particles alive at once (per-player budget). */
    maxParticles: number;
    /** Bloom intensity 0..1 (reduced by "reduce flashing" option). */
    bloom: number;
  };

  audio: {
    master: number;
    music: number;
    sfx: number;
  };

  input: {
    /** Touch joystick radius (px) at sensitivity 1. */
    joystickRadius: number;
    /** Swipe distance (px) that triggers a dash. */
    swipeThreshold: number;
    /** Hold duration (s) to trigger fast-fall. */
    holdThreshold: number;
    /** Aim-assist strength on touch (0..1). */
    aimAssist: number;
    /** Keyboard/gamepad dash cooldown mirrors dash.cooldown. */
  };

  quality: {
    /** Target FPS for automatic quality scaling. */
    targetFps: number;
    /** Downgrade quality when fps drops below this. */
    degradeFps: number;
    /** Max devicePixelRatio cap. */
    maxDpr: number;
  };
}

export const CONFIG: Config = {
  sim: {
    tickRate: 60,
    matchSeconds: 180,
    maxPlayers: 8,
    minPlayers: 2,
  },
  player: {
    startLight: 50,
    maxLight: 100,
    drainPerSecond: 1,
    baseRadius: 14,
    radiusPerLight: 0.12,
    baseMoveSpeed: 220,
    speedPerLight: 1.6,
    gravity: 300,
    maxFallSpeed: 420,
    fastFallMultiplier: 2.2,
    bounce: 0.55,
    wallKickCooldown: 0.25,
    wallKickImpulse: 260,
  },
  dash: {
    cost: 10,
    impulse: 520,
    activeDuration: 0.18,
    cooldown: 0.35,
    counterWindow: 0.12,
    refundOnHit: 10,
    stealOnHit: 20,
  },
  combo: {
    window: 3,
    maxMultiplier: 5,
    lightPerStep: 2,
  },
  light: {
    nearMiss: 3,
    edgeGrindPerSecond: 4,
    wallKickChain: 2,
    shadowSteal: 15,
    shadowSabotagePerSecond: 6,
  },
  darkness: {
    startY: 20,
    speed: 1.4,
    acceleration: 0.01,
    blackoutMultiplier: 2,
  },
  shaft: {
    halfWidth: 170,
    floorY: 620,
    grindTolerance: 26,
  },
  phases: {
    duration: 30,
    warning: 3,
    blackout: 30,
    laserWidth: 10,
    laserPeriod: 2.2,
    mirrorSpeed: 1.2,
    gravityFlipInterval: 4,
    crumbleLifetime: 3.5,
    windAccel: 160,
  },
  powerups: {
    duration: 6,
    spawnInterval: 8,
    maxActive: 3,
    chainJumps: 3,
    chainLight: 12,
    blackHoleRadius: 120,
    timeSlow: 0.5,
    shieldDuration: 4,
  },
  bots: {
    reactionEasy: 0.5,
    reactionMedium: 0.3,
    reactionHard: 0.15,
    aggressionEasy: 0.3,
    aggressionMedium: 0.6,
    aggressionHard: 0.9,
    darknessAwareness: 0.8,
    dashReserveLight: 15,
    dashAlignMin: 0.5,
    dashRange: 300,
    retreatMargin: 180,
    safeMargin: 220,
    powerupUseChance: 0.3,
    edgeGrindChance: 0.35,
    pickupChaseRange: 300,
    combatRange: 450,
    dangerIgnore: 0.15,
    chaseRivalWeight: 0.75,
    idleDriftDown: 120,
    comboMaintainWindow: 1,
    safeFloorBuffer: 40,
    reactionJitter: 0.08,
  },
  effects: {
    shakeOnHit: 12,
    shakeDecay: 30,
    hitStop: 0.08,
    slowMoScale: 0.25,
    slowMoDuration: 1.2,
    trailLength: 12,
    maxParticles: 120,
    bloom: 0.6,
  },
  audio: {
    master: 0.9,
    music: 0.6,
    sfx: 0.8,
  },
  input: {
    joystickRadius: 70,
    swipeThreshold: 40,
    holdThreshold: 0.25,
    aimAssist: 0.6,
  },
  quality: {
    targetFps: 60,
    degradeFps: 45,
    maxDpr: 2,
  },
};

/** Neon palette — bright hues on deep darkness. */
export const COLORS = {
  bg: 0x05060a,
  bgDeep: 0x020305,
  wall: 0x1a2b4a,
  darkness: 0x0a0612,
  darknessGlow: 0x3a1a5a,
  floor: 0x14203a,
  laser: 0xff2a4d,
  mirror: 0x7ad7ff,
  platform: 0x2bd4a4,
  wind: 0x8fd0ff,
  powerup: 0xffd166,
  shadow: 0x2a2a3a,
  shadowGlow: 0x6a6aff,
  // Player spark hues (one per seat).
  sparks: [0x00f5d4, 0xff4d8d, 0xffe66d, 0x9efc1f, 0x845ef0, 0xff9f1c, 0x00bbf9, 0xf15bb5],
} as const;

/** User-adjustable options (settings screen), persisted to localStorage. */
export interface Settings {
  /** Touch joystick sensitivity multiplier. */
  sensitivity: number;
  /** On-screen control size multiplier. */
  controlSize: number;
  /** Left-handed layout (joystick on the right). */
  leftHanded: boolean;
  /** Reduce screen shake. */
  reduceShake: boolean;
  /** Reduce flashing / bloom intensity. */
  reduceFlashing: boolean;
  /** Master audio volume 0..1. */
  volumeMaster: number;
  /** Music volume 0..1. */
  volumeMusic: number;
  /** SFX volume 0..1. */
  volumeSfx: number;
  /** Haptics on touch where supported. */
  haptics: boolean;
  /** Quality preset: auto | low | medium | high. */
  quality: 'auto' | 'low' | 'medium' | 'high';
}

export const DEFAULT_SETTINGS: Settings = {
  sensitivity: 1,
  controlSize: 1,
  leftHanded: false,
  reduceShake: false,
  reduceFlashing: false,
  volumeMaster: 0.9,
  volumeMusic: 0.6,
  volumeSfx: 0.8,
  haptics: true,
  quality: 'auto',
};

const SETTINGS_KEY = 'lumenfall.settings.v1';

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<Settings>;
    return { ...DEFAULT_SETTINGS, ...parsed };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(s: Settings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
  } catch {
    // storage may be unavailable (private mode); ignore
  }
}