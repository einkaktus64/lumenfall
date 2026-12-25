import { Application } from 'pixi.js';
import { COLORS, CONFIG, loadSettings, type Settings } from '../config';
import type { Difficulty } from '../types';
import { World } from '../game/World';
import { Player } from '../game/Player';
import { Bot } from '../game/Bot';
import type { GameEvent } from '../game/World';
import { RNG, dailySeed } from '../util/rng';
import { clamp } from '../util/math';
import { Renderer } from '../render/Renderer';
import { Hud } from '../ui/Hud';
import { Results } from '../ui/Results';
import { AudioEngine } from '../audio/AudioEngine';
import { InputManager } from '../input/InputManager';
import { buildTitle, buildPause } from './screens';

const STEP = 1 / CONFIG.sim.tickRate;
const BOT_NAMES = ['VEX', 'PYRE', 'NOVA', 'EMBER', 'ZEPHYR', 'ASH', 'HALO', 'GLIMMER', 'SABLE', 'CINDER'];
const BEST_KEY = 'lumenfall.best.v1';

function loadBest(): number {
  try {
    return Number(localStorage.getItem(BEST_KEY) ?? 0) || 0;
  } catch {
    return 0;
  }
}

function saveBest(v: number): void {
  try {
    localStorage.setItem(BEST_KEY, String(Math.floor(v)));
  } catch {
    /* storage unavailable */
  }
}

type Screen = 'title' | 'game';

/** Owns the game loop, screen flow and all subsystem wiring. */
export class App {
  private app!: Application;
  private renderer: Renderer | null = null;
  private input!: InputManager;
  private audio = new AudioEngine();
  private settings: Settings = loadSettings();

  private uiRoot!: HTMLDivElement;
  private titleEl: HTMLElement | null = null;
  private pauseEl: HTMLElement | null = null;
  private hud: Hud | null = null;
  private results: Results | null = null;

  private world: World | null = null;
  private screen: Screen = 'title';
  private paused = false;
  private endTimer = -1;
  private accumulator = 0;
  private lastTime = 0;
  private mode: 'quick' | 'daily' = 'quick';
  private difficulty: Difficulty = 'medium';
  private best = loadBest();
  private matchEvents: GameEvent[] = [];
  private playerNames = new Map<string, string>();

  static async start(host: HTMLElement): Promise<App> {
    const app = new App();
    await app.boot(host);
    return app;
  }

  private async boot(host: HTMLElement): Promise<void> {
    this.app = new Application();
    await this.app.init({
      resizeTo: window,
      antialias: true,
      background: COLORS.bg,
      preference: 'webgpu',
    });
    this.app.canvas.style.position = 'absolute';
    this.app.canvas.style.inset = '0';
    host.appendChild(this.app.canvas);

    this.uiRoot = document.createElement('div');
    this.uiRoot.id = 'lf-ui-root';
    this.uiRoot.style.cssText =
      'position:absolute;inset:0;z-index:10;pointer-events:none;overflow:hidden;';
    host.appendChild(this.uiRoot);

    this.renderer = new Renderer(this.app);
    this.renderer.resize(window.innerWidth, window.innerHeight);

    this.input = new InputManager(this.settings);
    this.input.attach(this.app.canvas);

    this.audio.setSettings(this.settings);
    const unlock = (): void => {
      this.audio.init();
      void this.audio.unlock();
    };
    window.addEventListener('pointerdown', unlock, { once: true });
    window.addEventListener('keydown', unlock, { once: true });

    window.addEventListener('resize', () => {
      this.renderer?.resize(window.innerWidth, window.innerHeight);
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.setPaused(true);
    });

    this.showTitle();
    this.lastTime = performance.now();
    this.app.ticker.add(() => this.frame());
  }

  // --- screens ---------------------------------------------------------

  private showTitle(): void {
    this.teardownMatch();
    this.screen = 'title';
    this.titleEl?.remove();
    this.titleEl = buildTitle({
      onQuick: (d) => this.startMatch(d, false),
      onDaily: () => this.startMatch('medium', true),
      bestScore: this.best,
    });
    this.uiRoot.appendChild(this.titleEl);
  }

  private setPaused(p: boolean): void {
    if (this.screen !== 'game' || p === this.paused) return;
    this.paused = p;
    this.input.setPaused(p);
    if (p) {
      this.audio.suspend();
      this.pauseEl = buildPause({
        onResume: () => this.setPaused(false),
        onQuit: () => {
          this.setPaused(false);
          this.showTitle();
        },
      });
      this.uiRoot.appendChild(this.pauseEl);
    } else {
      void this.audio.resume();
      this.pauseEl?.remove();
      this.pauseEl = null;
    }
  }

  // --- match lifecycle -------------------------------------------------

  private startMatch(difficulty: Difficulty, daily: boolean): void {
    this.teardownMatch();
    this.mode = daily ? 'daily' : 'quick';
    this.difficulty = difficulty;
    this.titleEl?.remove();
    this.titleEl = null;

    const seed = daily ? dailySeed() : (Date.now() >>> 0);
    const world = new World({ seed, authoritative: true });
    this.world = world;

    const local = new Player('local', 0, 'You', false);
    world.addPlayer(local);

    const names = new Map<string, string>([['local', 'You']]);
    const rng = new RNG(seed ^ 0x9e3779b9);
    const botNames = [...BOT_NAMES];
    rng.shuffle(botNames);
    for (let i = 0; i < 3; i++) {
      const id = `bot-${i}`;
      const p = new Player(id, i + 1, botNames[i] as string, true);
      new Bot().attach(p, difficulty, new RNG((seed ^ (0x85ebca6b * (i + 1))) >>> 0));
      world.addPlayer(p);
      names.set(id, botNames[i] as string);
    }

    this.playerNames = names;
    this.hud = new Hud(this.uiRoot);
    for (const [id, name] of names) this.hud.registerPlayer(id, name);

    this.screen = 'game';
    this.paused = false;
    this.endTimer = -1;
    this.accumulator = 0;
    this.matchEvents = [];

    this.audio.init();
    void this.audio.unlock();
    this.audio.setSettings(this.settings);
  }

  private teardownMatch(): void {
    this.world = null;
    this.hud?.dispose();
    this.hud = null;
    this.results?.dispose();
    this.results = null;
    this.pauseEl?.remove();
    this.pauseEl = null;
    this.paused = false;
  }

  private finishMatch(): void {
    if (!this.world) return;
    const snap = this.world.snapshot();
    const local = snap.players.find((p) => p.id === 'local');
    if (local && local.score > this.best) {
      this.best = local.score;
      saveBest(this.best);
    }
    this.hud?.dispose();
    this.hud = null;

    this.results = new Results(this.uiRoot);
    const daily = this.mode === 'daily';
    this.results.show(snap, this.playerNames, {
      onRematch: () => this.startMatch(daily ? 'medium' : this.difficulty, daily),
      onQuit: () => this.showTitle(),
    });
  }

  // --- frame loop --------------------------------------------------------

  private frame(): void {
    const now = performance.now();
    let dt = (now - this.lastTime) / 1000;
    this.lastTime = now;
    dt = clamp(dt, 0, 0.1);

    const world = this.world;
    if (this.screen !== 'game' || !world || !this.renderer) return;
    if (this.paused) return;

    const slowMo = this.renderer.slowMoScale;
    if (!this.renderer.hitStopActive) this.accumulator += dt * slowMo;

    const localPlayer = world.players.find((p) => p.id === 'local');

    while (this.accumulator >= STEP) {
      this.accumulator -= STEP;
      const input = this.input.poll();
      if (localPlayer) {
        localPlayer.moveX = input.moveX;
        localPlayer.moveY = input.moveY;
        if (input.dashQueued) {
          localPlayer.wantDash = true;
          localPlayer.wantDashX = input.dashX;
          localPlayer.wantDashY = input.dashY;
        }
        localPlayer.wantFastFall = input.fastFall;
        if (input.wallKickQueued) localPlayer.wantWallKick = true;
        if (input.powerUpQueued) localPlayer.wantPowerUp = true;
      }
      // Aim assist + bot targets.
      this.input.setSelfPos(localPlayer?.x ?? 0, localPlayer?.y ?? 0);
      this.input.setTargets(
        world.players.filter((p) => p.id !== 'local' && !p.shadow).map((p) => ({ x: p.x, y: p.y })),
      );
      world.tick(STEP);
      if (world.events.length > 0) this.matchEvents.push(...world.events.splice(0));
    }

    const snapshot = world.snapshot();
    const events = this.matchEvents;
    this.matchEvents = [];

    // Audio: pressure rises as darkness nears the local player.
    if (localPlayer) {
      const gap = world.darknessY - (localPlayer.y - 260);
      this.audio.setPressure(clamp(gap / 260, 0, 1));
      this.audio.setShadow(localPlayer.shadow);
    }
    this.audio.setCountdown(world.remaining);
    this.audio.setBlackout(world.blackout);
    this.audio.handleEvents(events);

    this.renderer.sync(snapshot, events, this.settings, 'local');
    this.hud?.updateHud(snapshot, 'local');

    if (world.over) {
      if (this.endTimer < 0) this.endTimer = 0;
      this.endTimer += dt;
      if (this.endTimer > 1.6) this.finishMatch();
    }
  }
}
