import { Application } from 'pixi.js';
import { COLORS, CONFIG, loadSettings, type Settings } from '../config';
import type { Difficulty, InputMessage, WorldSnapshot } from '../types';
import {
  INPUT_FLAG_DASH,
  INPUT_FLAG_FASTFALL,
  INPUT_FLAG_POWERUP,
  INPUT_FLAG_WALLKICK,
} from '../types';
import { World } from '../game/World';
import { Player } from '../game/Player';
import { Bot } from '../game/Bot';
import type { GameEvent } from '../game/World';
import { RNG, dailySeed } from '../util/rng';
import { clamp } from '../util/math';
import { Renderer } from '../render/Renderer';
import { Hud } from '../ui/Hud';
import { Results } from '../ui/Results';
import { SettingsScreen } from '../ui/Settings';
import { Tutorial } from '../ui/Tutorial';
import { AudioEngine } from '../audio/AudioEngine';
import { InputManager, type InputState } from '../input/InputManager';
import { NetSession, parseShareLink, type MatchStartInfo } from '../net';
import { buildTitle, buildPause } from './screens';
import { OnlineUI } from './Online';

const TUTORIAL_KEY = 'lumenfall.tutorial.v1';

function tutorialDone(): boolean {
  try {
    return localStorage.getItem(TUTORIAL_KEY) === '1';
  } catch {
    return true;
  }
}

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

  // --- integration layers -------------------------------------------------
  private settingsScreen: SettingsScreen | null = null;
  private tutorial: Tutorial | null = null;
  private online: OnlineUI | null = null;
  private net: NetSession | null = null;
  private netMode: 'off' | 'host' | 'client' = 'off';
  private peerToPlayerId = new Map<string, string>();
  private netInputs = new Map<string, InputMessage>();
  private netSeq = 0;
  private hostTick = 0;
  private clientAccum = 0;
  private localNetId = 'local';
  private lastClientSnap: WorldSnapshot | null = null;
  private finished = false;
  private blurPaused = false;
  private moveAbove = false;
  private tutorialArmedOnce = false;
  private preRoom: string | null = null;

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
      if (document.hidden) {
        this.blurPaused = !this.paused;
        this.setPaused(true);
      } else if (this.blurPaused) {
        this.blurPaused = false;
        this.setPaused(false);
      }
    });
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' || e.key === 'p' || e.key === 'P') {
        if (this.screen === 'game' && !this.finished) this.setPaused(!this.paused);
      }
    });

    this.settingsScreen = new SettingsScreen(this.uiRoot);
    this.settingsScreen.onChange = (s) => {
      this.settings = s;
      this.input.setSettings(s);
      this.audio.setSettings(s);
    };

    this.preRoom = parseShareLink(window.location.href)?.room ?? null;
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
      onSettings: () => this.settingsScreen?.open(),
      onOnline: () => this.openOnline(this.preRoom ?? undefined),
      bestScore: this.best,
    });
    this.uiRoot.appendChild(this.titleEl);
  }

  private setPaused(p: boolean): void {
    if (this.screen !== 'game' || this.finished || p === this.paused) return;
    this.paused = p;
    this.input.setPaused(p);
    if (p) {
      this.audio.suspend();
      this.pauseEl = buildPause({
        onResume: () => this.setPaused(false),
        onSettings: () => this.settingsScreen?.open(),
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
    this.finished = false;
    this.moveAbove = false;
    this.renderer?.reset();
    this.input.resetHeld();
    if (!daily && this.net === null && !tutorialDone() && !this.tutorialArmedOnce) {
      this.armTutorial();
    }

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
    this.finished = false;
    this.tutorial?.dispose();
    this.tutorial = null;
    this.netInputs.clear();
    this.peerToPlayerId.clear();
  }

  private finishMatch(snap: WorldSnapshot): void {
    if (this.finished || this.results) return;
    this.finished = true;
    const local = snap.players.find((p) => p.id === this.localNetId);
    if (this.netMode === 'off' && local && local.score > this.best) {
      this.best = local.score;
      saveBest(this.best);
    }
    this.hud?.dispose();
    this.hud = null;
    if (this.netMode === 'host') void this.net?.broadcastMatchFinish();
    this.world = null;

    this.results = new Results(this.uiRoot);
    const daily = this.mode === 'daily';
    this.results.show(snap, this.playerNames, {
      onRematch: () => this.rematch(daily),
      onQuit: () => {
        if (this.netMode !== 'off') void this.leaveOnline();
        else this.showTitle();
      },
    });
  }

  private rematch(daily: boolean): void {
    if (this.netMode !== 'off') {
      if (this.netMode === 'host') void this.net?.startMatch();
      else void this.net?.requestRematch();
      return;
    }
    this.startMatch(daily ? 'medium' : this.difficulty, daily);
  }

  // --- frame loop --------------------------------------------------------

  private frame(): void {
    const now = performance.now();
    let dt = (now - this.lastTime) / 1000;
    this.lastTime = now;
    dt = clamp(dt, 0, 0.1);

    if (this.screen !== 'game' || !this.renderer || this.finished) return;
    if (this.netMode === 'client') {
      this.frameClient(dt);
      return;
    }
    const world = this.world;
    if (!world) return;
    if (this.paused) return;

    const slowMo = this.renderer.slowMoScale;
    if (!this.renderer.hitStopActive) this.accumulator += dt * slowMo;

    const localPlayer = world.players.find((p) => p.id === this.localNetId);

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
      if (this.tutorial) this.reportTutorial(input);
      if (this.netMode === 'host' && this.netInputs.size > 0) {
        for (const [pid, msg] of this.netInputs) {
          const p = world.players.find((x) => x.id === pid);
          if (!p || p.bot) continue;
          p.moveX = msg.mx;
          p.moveY = msg.my;
          if ((msg.flags & INPUT_FLAG_DASH) !== 0) {
            p.wantDash = true;
            const len = Math.hypot(msg.mx, msg.my);
            p.wantDashX = len > 0 ? msg.mx / len : 0;
            p.wantDashY = len > 0 ? msg.my / len : 1;
          }
          if ((msg.flags & INPUT_FLAG_FASTFALL) !== 0) p.wantFastFall = true;
          if ((msg.flags & INPUT_FLAG_WALLKICK) !== 0) p.wantWallKick = true;
          if ((msg.flags & INPUT_FLAG_POWERUP) !== 0) p.wantPowerUp = true;
        }
        this.netInputs.clear();
      }
      // Aim assist + bot targets.
      this.input.setSelfPos(localPlayer?.x ?? 0, localPlayer?.y ?? 0);
      this.input.setTargets(
        world.players
          .filter((p) => p.id !== this.localNetId && !p.shadow)
          .map((p) => ({ x: p.x, y: p.y })),
      );
      world.tick(STEP);
      if (world.events.length > 0) this.matchEvents.push(...world.events.splice(0));
      if (this.netMode === 'host') {
        this.hostTick++;
        if (this.hostTick % 4 === 0) void this.net?.broadcastSnapshot(world.snapshot());
      }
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
      if (this.endTimer > 1.6) this.finishMatch(world.snapshot());
    }
  }

  // --- tutorial ------------------------------------------------------------

  private reportTutorial(input: InputState): void {
    const t = this.tutorial;
    if (!t) return;
    const above = Math.hypot(input.moveX, input.moveY) > 0.5;
    if (above && !this.moveAbove) t.handleAction('move');
    this.moveAbove = above;
    if (input.dashQueued) t.handleAction('dash');
    if (input.wallKickQueued) t.handleAction('kick');
    if (input.powerUpQueued) t.handleAction('powerup');
  }

  private armTutorial(): void {
    this.tutorialArmedOnce = true;
    this.tutorial?.dispose();
    this.tutorial = new Tutorial(this.uiRoot, {
      onComplete: () => {
        this.tutorial?.dispose();
        this.tutorial = null;
      },
      onSkip: () => {
        try {
          localStorage.setItem(TUTORIAL_KEY, '1');
        } catch {
          /* storage unavailable */
        }
        this.tutorial?.dispose();
        this.tutorial = null;
      },
    });
    this.tutorial.show();
  }

  // --- client-side net match -------------------------------------------------

  private frameClient(dt: number): void {
    const net = this.net;
    const renderer = this.renderer;
    if (!net || !renderer) return;
    if (this.paused) return;
    this.clientAccum += dt;
    while (this.clientAccum >= STEP) {
      this.clientAccum -= STEP;
      net.sendInput(this.packInput(this.input.poll()));
    }
    const rs = net.getRenderState(Date.now());
    const latest = rs.snapshot;
    if (!latest) return;
    this.lastClientSnap = latest;
    const players = [...rs.others.values()];
    if (rs.own) players.unshift(rs.own);
    const view: WorldSnapshot = { ...latest, players };

    if (rs.own) {
      const gap = latest.darknessY - (rs.own.y - 260);
      this.audio.setPressure(clamp(gap / 260, 0, 1));
      this.audio.setShadow(rs.own.shadow);
    }
    this.audio.setCountdown(Math.max(0, CONFIG.sim.matchSeconds - latest.elapsed));
    this.audio.setBlackout(latest.phase === 'blackout');
    renderer.sync(view, [], this.settings, this.localNetId);
    this.hud?.updateHud(view, this.localNetId);

    if (latest.over) {
      if (this.endTimer < 0) this.endTimer = 0;
      this.endTimer += dt;
      if (this.endTimer > 1.6) this.finishMatch(latest);
    }
  }

  private packInput(input: InputState): InputMessage {
    let flags = 0;
    if (input.dashQueued) flags |= INPUT_FLAG_DASH;
    if (input.fastFall) flags |= INPUT_FLAG_FASTFALL;
    if (input.wallKickQueued) flags |= INPUT_FLAG_WALLKICK;
    if (input.powerUpQueued) flags |= INPUT_FLAG_POWERUP;
    this.netSeq = (this.netSeq + 1) >>> 0;
    return {
      mx: input.moveX,
      my: input.moveY,
      flags,
      seq: this.netSeq,
      t: performance.now() / 1000,
    };
  }

  // --- online rooms ----------------------------------------------------------

  private openOnline(prefill?: string): void {
    this.online ??= new OnlineUI(this.uiRoot, {
      join: (code, name) => this.joinRoom(code, name),
      leave: () => void this.leaveOnline(),
      setReady: (r) => void this.net?.setReady(r),
      startMatch: () => void this.net?.startMatch(),
    });
    this.online.showRoom(prefill);
  }

  private async joinRoom(code: string, name: string): Promise<void> {
    await this.net?.leave().catch(() => undefined);
    const net = new NetSession({
      events: {
        onLobbyUpdate: (view) => {
          this.online?.setRoomCode(code);
          this.online?.showLobby(view);
        },
        onMatchStart: (info) => this.startOnlineMatch(info),
        onInput: (peerId, input) => {
          const pid = this.peerToPlayerId.get(peerId);
          if (pid) this.netInputs.set(pid, input);
        },
        onPeerLeave: (peerId) => this.onPeerLeaveHost(peerId),
        onHostGone: () => this.onHostGoneClient(),
        onError: (e) => this.online?.setStatus(`Connection error: ${e.message}`, true),
      },
    });
    this.net = net;
    await net.start(code, name);
    this.online?.setRoomCode(code);
  }

  private async leaveOnline(): Promise<void> {
    await this.net?.leave().catch(() => undefined);
    this.net = null;
    this.netMode = 'off';
    this.online?.close();
    this.showTitle();
  }

  private startOnlineMatch(info: MatchStartInfo): void {
    this.online?.close();
    this.teardownMatch();
    this.peerToPlayerId = new Map(info.players.map((p) => [p.peerId, `p${p.seat}`]));
    const myPeer = this.net?.peerId ?? '';
    const mine = info.players.find((p) => p.peerId === myPeer);
    this.localNetId = mine ? `p${mine.seat}` : 'local';
    this.titleEl?.remove();
    this.titleEl = null;
    this.screen = 'game';
    this.finished = false;
    this.endTimer = -1;
    this.accumulator = 0;
    this.clientAccum = 0;
    this.hostTick = 0;
    this.netSeq = 0;
    this.lastClientSnap = null;
    this.hud = new Hud(this.uiRoot);
    for (const p of info.players) this.hud.registerPlayer(`p${p.seat}`, p.name);
    this.renderer?.reset();
    this.input.resetHeld();

    if (this.net?.isHost) {
      this.netMode = 'host';
      this.mode = 'quick';
      const world = new World({ seed: info.seed, authoritative: true });
      this.world = world;
      this.playerNames = new Map();
      for (const p of info.players) {
        const pl = new Player(`p${p.seat}`, p.seat, p.name, false);
        world.addPlayer(pl);
        this.playerNames.set(`p${p.seat}`, p.name);
      }
      // Fill empty seats with bots so the arena always has rivals.
      const rng = new RNG((info.seed ^ 0x9e3779b9) >>> 0);
      const botNames = [...BOT_NAMES];
      rng.shuffle(botNames);
      const used = new Set(world.players.map((p) => p.seat));
      let seat = 0;
      let bi = 0;
      while (world.players.length < 4 && seat < CONFIG.sim.maxPlayers) {
        if (!used.has(seat)) {
          used.add(seat);
          const p = new Player(`p${seat}`, seat, botNames[bi++ % botNames.length] as string, true);
          new Bot().attach(p, 'medium', new RNG((info.seed ^ (0x85ebca6b * (seat + 1))) >>> 0));
          world.addPlayer(p);
          this.playerNames.set(p.id, p.name);
          this.hud?.registerPlayer(p.id, p.name);
        }
        seat++;
      }
      this.audio.init();
      void this.audio.unlock();
      this.audio.setSettings(this.settings);
    } else {
      this.netMode = 'client';
      this.world = null;
      this.playerNames = new Map(info.players.map((p) => [`p${p.seat}`, p.name]));
    }
  }

  private onPeerLeaveHost(peerId: string): void {
    if (this.netMode !== 'host' || !this.world) return;
    const pid = this.peerToPlayerId.get(peerId);
    if (!pid) return;
    const p = this.world.players.find((x) => x.id === pid);
    if (!p || p.bot) return;
    new Bot().attach(p, 'medium', new RNG((Date.now() ^ (p.seat * 0x85ebca6b)) >>> 0));
  }

  private onHostGoneClient(): void {
    if (this.netMode !== 'client') return;
    this.online?.setStatus('Host left — match ended.', true);
    const snap = this.lastClientSnap;
    void this.net?.leave().catch(() => undefined);
    this.net = null;
    this.netMode = 'off';
    if (snap) this.finishMatch(snap);
    else this.showTitle();
  }
}
