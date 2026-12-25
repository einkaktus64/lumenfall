import { CONFIG, DEFAULT_SETTINGS, type Settings } from '../config';
import type { GameEvent } from '../game/World';
import { clamp, damp, lerp } from '../util/math';

const NOISE_SECONDS = 2;
const GRIND_HANG_TIME = 0.6;

/** Max concurrent hit/thump voices; the oldest is stolen when the cap is reached. */
const MAX_HIT_VOICES = 6;

/** Arpeggio pitch set (A minor), shared by every arpeggio note — no per-note allocation. */
const ARP_NOTES = [220, 261.63, 329.63, 440, 523.25, 659.25, 783.99, 880] as const;

type ArpVoice = {
  osc: OscillatorNode;
  gain: GainNode;
  /** Context time at which the current note's gain tail finishes. */
  until: number;
};

/**
 * Lumenfall audio engine.
 *
 * Everything is synthesized with the Web Audio API — no audio files, no samples.
 * Lazy AudioContext, unlocked on the first user gesture.
 *
 * Gain graph:
 *   musicBus --> master --> destination
 *   sfxBus   --> master --> destination
 *
 * Adaptive music (pad + arpeggio + tension + rumble) is driven by
 * `setPressure(0..1)` from darkness proximity and runs allocation-free after
 * the music voices have been started. SFX voices are created per event (events
 * are sparse); the per-frame music path allocates nothing.
 *
 * Extra state-driven voices (all guarded, never throw):
 *   setCountdown(s)   soft beep per whole second once remaining <= 10s
 *   setBlackout(bool) crossfade to darker, sparser music layer (final 30s)
 *   setShadow(bool)   duck music + sustain low drone while local is a shadow
 * Mix safety: hit/thump voices are capped at MAX_HIT_VOICES (oldest stolen);
 * grind stays a single looping voice (one <= any per-type cap).
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private pressure = 0;
  private pressureTarget = 0;

  private rafId = -1;
  private lastMusicTime = 0;
  private musicAccum = 0;

  private padFilter: BiquadFilterNode | null = null;
  private padOut: GainNode | null = null;
  private arpVoices: ArpVoice[] = [];
  private arpIndex = 0;
  private tensionFilt: BiquadFilterNode | null = null;
  private tensionGain: GainNode | null = null;
  private rumOut: GainNode | null = null;

  private grindSrc: AudioBufferSourceNode | null = null;
  private grindFilt: BiquadFilterNode | null = null;
  private grindGain: GainNode | null = null;
  private grindPan: StereoPannerNode | null = null;
  private grindLfo: OscillatorNode | null = null;
  private grindLfoG: GainNode | null = null;
  private grindTrem: OscillatorNode | null = null;
  private grindTremG: GainNode | null = null;
  private grindStopAt = 0;
  private grindActive = false;

  /* ------------------------------------------------------------------ countdown / blackout / shadow state */

  /** Last whole second that got a countdown beep (-1 = not counting down). */
  private countdownLastSecond = -1;
  /** Blackout crossfade amount 0..1, smoothed; drives the darker final-30s layer. */
  private blackoutAmount = 0;
  private blackoutTarget = 0;
  /** Local-player shadow state: duck music slightly + sustain a low drone. */
  private shadowActive = false;
  private musicDuck = 1;
  private musicDuckTarget = 1;
  private musicBaseGain = 1;
  /** Sustained low drone for the shadow state; created lazily, never stopped. */
  private shadowOut: GainNode | null = null;
  /** Capped hit-voice pool (max MAX_HIT_VOICES); slots are reused, zero alloc when full. */
  private hitSlots: { osc: OscillatorNode; g: GainNode; started: number; stopTime: number }[] = [];

  /* ------------------------------------------------------------------ lifecycle */

  init(): void {
    if (this.ctx) return;
    if (typeof window === 'undefined') return;
    const Ctor = window.AudioContext;
    if (!Ctor) return;

    this.ctx = new Ctor();
    const ctx = this.ctx;

    this.masterGain = ctx.createGain();
    this.musicGain = ctx.createGain();
    this.sfxGain = ctx.createGain();
    this.musicGain.connect(this.masterGain);
    this.sfxGain.connect(this.masterGain);
    this.masterGain.connect(ctx.destination);

    // One-shot reusable noise buffer (dash, flip, grind scrape, impacts).
    const nb = ctx.createBuffer(1, NOISE_SECONDS * ctx.sampleRate, ctx.sampleRate);
    const ch = nb.getChannelData(0);
    for (let i = 0; i < ch.length; i++) {
      ch[i] = Math.random() * 2 - 1;
    }
    this.noiseBuffer = nb;

    this.applySettings(DEFAULT_SETTINGS);
  }

  /** Resume the context on the first user gesture and start the music loop. */
  unlock(): Promise<void> {
    const ctx = this.ctx;
    if (!ctx || ctx.state === 'closed') return Promise.resolve();
    if (ctx.state === 'running') {
      this.startMusic();
      this.startLoop();
      return Promise.resolve();
    }
    return ctx
      .resume()
      .then(() => {
        this.startMusic();
        this.startLoop();
      })
      .catch(() => {
        // Audio startup can be blocked by policy; never throw into the game loop.
      });
  }

  suspend(): void {
    this.stopLoop();
    const ctx = this.ctx;
    if (ctx && ctx.state === 'running') {
      try {
        ctx.suspend();
      } catch {
        // ignore
      }
    }
  }

  resume(): Promise<void> {
    const ctx = this.ctx;
    if (!ctx || ctx.state === 'closed') return Promise.resolve();
    if (ctx.state === 'running') {
      this.startMusic();
      this.startLoop();
      return Promise.resolve();
    }
    return ctx
      .resume()
      .then(() => {
        this.startMusic();
        this.startLoop();
      })
      .catch(() => {
        // ignore
      });
  }

  setPressure(p: number): void {
    this.pressureTarget = clamp(p, 0, 1);
  }

  /** Called each frame with `world.remaining` (s). At 10s or below a soft beep
   * ticks once per whole second; above 10s it stays silent. */
  setCountdown(secondsRemaining: number): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const sec = Math.floor(secondsRemaining);
    if (sec > 10) {
      this.countdownLastSecond = -1;
      return;
    }
    if (sec <= 0 || sec === this.countdownLastSecond) return;
    this.countdownLastSecond = sec;
    this.playCountdownBeep(ctx.currentTime);
  }

  /** Crossfade the music into the darker, sparser Blackout layer (final 30s).
   * Reversible: deactivating crossfades back to the normal mix. */
  setBlackout(active: boolean): void {
    this.blackoutTarget = active ? 1 : 0;
  }

  /** Local-player shadow state: ducks music slightly and sustains a low drone. */
  setShadow(active: boolean): void {
    const ctx = this.ctx;
    if (!ctx || this.shadowActive === active) return;
    const t = ctx.currentTime;
    this.shadowActive = active;
    this.musicDuckTarget = active ? 0.72 : 1;
    this.ensureShadowDrone(t);
    const out = this.shadowOut;
    if (out) {
      out.gain.cancelScheduledValues(t);
      out.gain.setValueAtTime(out.gain.value, t);
      out.gain.setTargetAtTime(active ? 0.05 : 0, t, 0.25);
    }
  }

  setSettings(settings: Settings): void {
    this.applySettings(settings);
  }

  dispose(): void {
    this.stopLoop();
    const ctx = this.ctx;
    if (ctx) {
      try {
        ctx.suspend();
      } catch {
        // ignore
      }
      void (async () => {
        try {
          await ctx.close();
        } catch {
          // ignore
        }
      })();
    }
    this.ctx = null;
    this.masterGain = null;
    this.musicGain = null;
    this.sfxGain = null;
    this.noiseBuffer = null;
    this.padFilter = null;
    this.padOut = null;
    this.arpVoices = [];
    this.tensionFilt = null;
    this.tensionGain = null;
    this.rumOut = null;
    this.grindSrc = null;
    this.grindFilt = null;
    this.grindGain = null;
    this.grindPan = null;
    this.grindLfo = null;
    this.grindLfoG = null;
    this.grindTrem = null;
    this.grindTremG = null;
    this.shadowOut = null;
    this.hitSlots = [];
  }

  /* ------------------------------------------------------------------ events */

  handleEvents(events: GameEvent[]): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;

    try {
      // Indexed loop: zero allocations per tick (no iterator objects).
      for (let i = 0; i < events.length; i++) {
        const ev = events[i];
        if (ev === undefined) continue;
        switch (ev.type) {
          case 'dash':
            this.playDash(ev, now);
            break;
          case 'hit':
            this.playHit(ev, now);
            break;
          case 'counter':
            this.playCounter(ev, now);
            break;
          case 'kick':
            this.playKick(ev, now);
            break;
          case 'nearmiss':
            this.playNearMiss(ev, now);
            break;
          case 'grind': {
            const panX = this.panX(ev.x);
            this.grindStopAt = now + GRIND_HANG_TIME;
            if (!this.grindActive) this.startGrind(now, panX);
            else if (this.grindPan) this.grindPan.pan.value = panX;
            break;
          }
          case 'shadow':
            this.playShadow(ev, now);
            break;
          case 'revive':
            this.playRevive(ev, now);
            break;
          case 'powerup':
            this.playPowerUp(ev, now);
            break;
          case 'warn':
            this.playWarn(ev, now);
            break;
          case 'flip':
            this.playFlip(ev, now);
            break;
          case 'end':
            this.playEnd(ev, now);
            break;
          case 'phase':
            if (ev.phase === 'blackout') this.pressureTarget = 1;
            break;
        }
      }
    } catch {
      // Never throw into the game loop.
    }

    if (this.grindActive && now >= this.grindStopAt) {
      this.stopGrind(now);
    }
  }

  /* ------------------------------------------------------------------ SFX voices */

  private panX(x: number | undefined): number {
    return x == null ? 0 : clamp(x / CONFIG.shaft.halfWidth, -1, 1);
  }

  /** Connect `node` through a stereo panner to the SFX bus. */
  private patch(node: AudioNode, panX: number): void {
    const ctx = this.ctx;
    const sfx = this.sfxGain;
    if (!ctx || !sfx) return;
    const pan = new StereoPannerNode(ctx);
    pan.pan.value = panX;
    node.connect(pan);
    pan.connect(sfx);
  }

  /** Filtered noise whoosh, pan by x, length scaled by intensity. */
  private playDash(ev: GameEvent, t: number): void {
    const ctx = this.ctx;
    const nb = this.noiseBuffer;
    if (!ctx || !nb) return;
    const intensity = clamp(ev.intensity ?? 1, 0.02, 1);
    const dur = 0.28 + 0.14 * intensity;
    const src = ctx.createBufferSource();
    src.buffer = nb;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = 1.2;
    f.frequency.setValueAtTime(1700, t);
    f.frequency.exponentialRampToValueAtTime(240, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.55 * intensity, t + 0.025);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f);
    f.connect(g);
    this.patch(g, this.panX(ev.x));
    src.start(t);
    src.stop(t + dur);
  }

  /** Low sine thump (110 -> 45 Hz) plus a filtered noise impact. */
  private playHit(ev: GameEvent, t: number): void {
    const ctx = this.ctx;
    const nb = this.noiseBuffer;
    if (!ctx) return;
    const intensity = clamp(ev.intensity ?? 1, 0.02, 1);
    const panX = this.panX(ev.x);

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(110, t);
    osc.frequency.exponentialRampToValueAtTime(45, t + 0.18);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.5 * intensity, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
    osc.connect(g);
    this.patch(g, panX);
    osc.start(t);
    osc.stop(t + 0.22);
    this.registerHitVoice(osc, g, t, t + 0.22);

    if (nb) {
      const src = ctx.createBufferSource();
      src.buffer = nb;
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = 900;
      const g2 = ctx.createGain();
      g2.gain.setValueAtTime(0, t);
      g2.gain.linearRampToValueAtTime(0.35 * intensity, t + 0.005);
      g2.gain.exponentialRampToValueAtTime(0.0001, t + 0.07);
      src.connect(f);
      f.connect(g2);
      this.patch(g2, panX);
      src.start(t);
      src.stop(t + 0.075);
    }
  }

  /** Bright dual-sine ping. */
  private playCounter(ev: GameEvent, t: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const panX = this.panX(ev.x);
    const mix = ctx.createGain();
    for (const f of [1046.5, 1568.0]) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, t);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.16, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
      osc.connect(g);
      g.connect(mix);
      osc.start(t);
      osc.stop(t + 0.35);
    }
    this.patch(mix, panX);
  }

  /** Short thump (130 -> 55 Hz) plus a noise click. */
  private playKick(ev: GameEvent, t: number): void {
    const ctx = this.ctx;
    const nb = this.noiseBuffer;
    if (!ctx) return;
    const intensity = clamp(ev.intensity ?? 1, 0.02, 1);
    const panX = this.panX(ev.x);

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(130, t);
    osc.frequency.exponentialRampToValueAtTime(55, t + 0.14);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.5 * intensity, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
    osc.connect(g);
    this.patch(g, panX);
    osc.start(t);
    osc.stop(t + 0.18);
    this.registerHitVoice(osc, g, t, t + 0.18);

    if (nb) {
      const src = ctx.createBufferSource();
      src.buffer = nb;
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = 3000;
      const g2 = ctx.createGain();
      g2.gain.setValueAtTime(0, t);
      g2.gain.linearRampToValueAtTime(0.35 * intensity, t + 0.005);
      g2.gain.exponentialRampToValueAtTime(0.0001, t + 0.035);
      src.connect(f);
      f.connect(g2);
      this.patch(g2, panX);
      src.start(t);
      src.stop(t + 0.04);
    }
  }

  /** Tiny soft tick. */
  private playNearMiss(ev: GameEvent, t: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const panX = this.panX(ev.x);
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(2200, t);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.12, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
    osc.connect(g);
    this.patch(g, panX);
    osc.start(t);
    osc.stop(t + 0.06);
  }

  /** Low detuned drone burst (shadow possession). */
  private playShadow(ev: GameEvent, t: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const panX = this.panX(ev.x);
    const mix = ctx.createGain();
    for (const f of [55, 55.4]) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, t);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.12, t);
      osc.connect(g);
      g.connect(mix);
      osc.start(t);
      osc.stop(t + 1.4);
    }
    const env = ctx.createGain();
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(0.25, t + 0.2);
    env.gain.exponentialRampToValueAtTime(0.0001, t + 1.3);
    mix.connect(env);
    this.patch(env, panX);
  }

  /** Rising sine glissando. */
  private playRevive(ev: GameEvent, t: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const panX = this.panX(ev.x);
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(220, t);
    osc.frequency.linearRampToValueAtTime(900, t + 0.5);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.3, t + 0.08);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.7);
    osc.connect(g);
    this.patch(g, panX);
    osc.start(t);
    osc.stop(t + 0.75);
  }

  /** Two-note chime. */
  private playPowerUp(ev: GameEvent, t: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const panX = this.panX(ev.x);
    const mix = ctx.createGain();
    for (const f of [659.25, 987.77]) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, t);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.18, t + 0.05);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.9);
      osc.connect(g);
      g.connect(mix);
      osc.start(t);
      osc.stop(t + 1.0);
    }
    this.patch(mix, panX);
  }

  /** Short alternating siren alarm. */
  private playWarn(ev: GameEvent, t: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const intensity = clamp(ev.intensity ?? 1, 0.02, 1);
    const panX = this.panX(ev.x);
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(900, t);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.3 * intensity, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
    osc.connect(g);
    this.patch(g, panX);
    osc.start(t);
    osc.stop(t + 0.52);
    for (let k = 0; k < 4; k++) {
      osc.frequency.setValueAtTime(k % 2 === 0 ? 900 : 1100, t + k * 0.11 + 0.02);
    }
  }

  /** Short noise whoosh (wall flip / dash variant). */
  private playFlip(ev: GameEvent, t: number): void {
    const ctx = this.ctx;
    const nb = this.noiseBuffer;
    if (!ctx || !nb) return;
    const intensity = clamp(ev.intensity ?? 1, 0.02, 1);
    const dur = 0.24;
    const src = ctx.createBufferSource();
    src.buffer = nb;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = 1;
    f.frequency.setValueAtTime(1300, t);
    f.frequency.exponentialRampToValueAtTime(150, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.45 * intensity, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f);
    f.connect(g);
    this.patch(g, this.panX(ev.x));
    src.start(t);
    src.stop(t + dur);
  }

  /** Final chord sting with a low rumble tail. */
  private playEnd(ev: GameEvent, t: number): void {
    const ctx = this.ctx;
    const nb = this.noiseBuffer;
    if (!ctx) return;
    const panX = this.panX(ev.x);
    const mix = ctx.createGain();
    for (const f of [110, 130.81, 164.81, 220]) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, t);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.1, t + 0.35);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 2.6);
      osc.connect(g);
      g.connect(mix);
      osc.start(t);
      osc.stop(t + 2.8);
    }
    this.patch(mix, panX);
    if (nb) {
      const src = ctx.createBufferSource();
      src.buffer = nb;
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = 160;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.06, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 2.2);
      src.connect(f);
      f.connect(g);
      this.patch(g, panX);
      src.start(t);
      src.stop(t + 2.3);
    }
  }

  /** Allocate a slot from the capped hit-voice pool, stealing (fading out) the
   * oldest voice when full. Keeps concurrent hit/thump voices <= MAX_HIT_VOICES
   * with zero allocations once the pool is full. */
  private registerHitVoice(osc: OscillatorNode, g: GainNode, started: number, stopTime: number): void {
    const slots = this.hitSlots;
    let free = -1;
    let oldest = -1;
    let oldestT = Infinity;
    for (let i = 0; i < slots.length; i++) {
      const s = slots[i];
      if (!s) continue;
      if (s.stopTime <= started) {
        if (free < 0) free = i;
      } else if (s.started < oldestT) {
        oldestT = s.started;
        oldest = i;
      }
    }
    let slot = free;
    if (slot < 0) {
      if (slots.length >= MAX_HIT_VOICES) {
        const victim = slots[oldest];
        if (!victim) return;
        victim.g.gain.cancelScheduledValues(started);
        victim.g.gain.setValueAtTime(victim.g.gain.value, started);
        victim.g.gain.exponentialRampToValueAtTime(0.0001, started + 0.06);
        try {
          victim.osc.stop(started + 0.06);
        } catch {
          // ignore
        }
        slot = oldest;
      } else {
        slots.push({ osc, g, started, stopTime });
        return;
      }
    }
    if (slot < 0) return;
    slots[slot] = { osc, g, started, stopTime };
  }

  /** Soft center-panned beep; one per whole second during the final 10s. */
  private playCountdownBeep(t: number): void {
    const ctx = this.ctx;
    const sfx = this.sfxGain;
    if (!ctx || !sfx) return;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(700, t);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.1, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);
    osc.connect(g);
    g.connect(sfx);
    osc.start(t);
    osc.stop(t + 0.16);
  }

  /** Lazily create the sustained low drone used while the local player is a shadow. */
  private ensureShadowDrone(t: number): void {
    const ctx = this.ctx;
    const music = this.musicGain;
    if (!ctx || !music || this.shadowOut) return;

    const o1 = ctx.createOscillator();
    o1.type = 'sine';
    o1.frequency.setValueAtTime(55, t);
    const o2 = ctx.createOscillator();
    o2.type = 'sine';
    o2.frequency.setValueAtTime(61, t); // detuned pair: slow, moody beat
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(220, t);
    const g1 = ctx.createGain();
    g1.gain.setValueAtTime(0.04, t);
    const g2 = ctx.createGain();
    g2.gain.setValueAtTime(0.04, t);
    const out = ctx.createGain();
    out.gain.setValueAtTime(0, t);

    o1.connect(g1);
    o2.connect(g2);
    g1.connect(f);
    g2.connect(f);
    f.connect(out);
    out.connect(music);

    o1.start(t);
    o2.start(t);

    this.shadowOut = out;
  }

  /* ------------------------------------------------------------------ grind voice (looping scrape) */

  private startGrind(t: number, panX: number): void {
    const ctx = this.ctx;
    const sfx = this.sfxGain;
    const nb = this.noiseBuffer;
    if (!ctx || !sfx || !nb || this.grindActive) return;

    const src = ctx.createBufferSource();
    src.buffer = nb;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = 1;
    f.frequency.setValueAtTime(500, t);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.6, t);
    const pan = new StereoPannerNode(ctx);
    pan.pan.value = panX;

    // LFO modulates the bandpass center frequency (the "scrape").
    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.setValueAtTime(3.5, t);
    const lfoG = ctx.createGain();
    lfoG.gain.setValueAtTime(330, t);
    // Tremolo modulates the amplitude.
    const trem = ctx.createOscillator();
    trem.type = 'sine';
    trem.frequency.setValueAtTime(5.5, t);
    const tremG = ctx.createGain();
    tremG.gain.setValueAtTime(0.12, t);

    tremG.connect(g.gain);
    lfoG.connect(f.frequency);
    src.connect(f);
    f.connect(g);
    g.connect(pan);
    pan.connect(sfx);

    src.start(t);
    lfo.start(t);
    trem.start(t);

    this.grindSrc = src;
    this.grindFilt = f;
    this.grindGain = g;
    this.grindPan = pan;
    this.grindLfo = lfo;
    this.grindLfoG = lfoG;
    this.grindTrem = trem;
    this.grindTremG = tremG;
    this.grindActive = true;
    this.grindStopAt = t + GRIND_HANG_TIME;
  }

  private stopGrind(t: number): void {
    if (!this.grindActive) return;
    const stopOsc = (o: OscillatorNode | null): void => {
      if (o) {
        try {
          o.stop(t);
        } catch {
          // ignore
        }
      }
    };
    stopOsc(this.grindLfo);
    stopOsc(this.grindTrem);
    const src = this.grindSrc;
    if (src) {
      try {
        src.stop(t);
      } catch {
        // ignore
      }
    }
    for (const node of [
      this.grindFilt,
      this.grindGain,
      this.grindPan,
      this.grindLfo,
      this.grindLfoG,
      this.grindTrem,
      this.grindTremG,
    ]) {
      if (node) {
        try {
          node.disconnect();
        } catch {
          // ignore
        }
      }
    }
    this.grindSrc = null;
    this.grindFilt = null;
    this.grindGain = null;
    this.grindPan = null;
    this.grindLfo = null;
    this.grindLfoG = null;
    this.grindTrem = null;
    this.grindTremG = null;
    this.grindActive = false;
  }

  /* ------------------------------------------------------------------ adaptive music */

  private startMusic(): void {
    const ctx = this.ctx;
    if (!ctx || this.padFilter) return;
    const t = ctx.currentTime;
    const master = this.masterGain;
    const music = this.musicGain;
    if (!master || !music) return;

    // Pad: detuned A minor chord drone through a low-pass filter.
    const padFilter = ctx.createBiquadFilter();
    padFilter.type = 'lowpass';
    padFilter.Q.value = 1;
    const padOut = ctx.createGain();
    padOut.gain.setValueAtTime(0.005, t);
    const padNotes = [110, 130.81, 164.81, 220];
    for (const base of padNotes) {
      for (const det of [-0.005, 0.005]) {
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(base * (1 + det), t);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.03, t);
        osc.connect(g);
        g.connect(padFilter);
        osc.start(t);
      }
    }
    padFilter.connect(padOut);
    padOut.connect(music);
    this.padFilter = padFilter;
    this.padOut = padOut;

    // Arpeggio voice pool: oscillators run forever; notes are gain/frequency
    // ramps, so triggering a note allocates nothing.
    for (let i = 0; i < 3; i++) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(220, t);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      osc.connect(g);
      g.connect(music);
      osc.start(t);
      this.arpVoices.push({ osc, gain: g, until: 0 });
    }

    // Tension: swept noise drone that fades in under pressure.
    const tensSrc = ctx.createBufferSource();
    tensSrc.buffer = this.noiseBuffer;
    tensSrc.loop = true;
    const tensFilt = ctx.createBiquadFilter();
    tensFilt.type = 'lowpass';
    tensFilt.frequency.setValueAtTime(900, t);
    const tensGain = ctx.createGain();
    tensGain.gain.setValueAtTime(0, t);
    tensSrc.connect(tensFilt);
    tensFilt.connect(tensGain);
    tensGain.connect(music);
    tensSrc.start(t);
    this.tensionFilt = tensFilt;
    this.tensionGain = tensGain;

    // Rumble: sub bass that appears during Blackout.
    const rumFilt = ctx.createBiquadFilter();
    rumFilt.type = 'lowpass';
    rumFilt.frequency.setValueAtTime(220, t);
    const rumOut = ctx.createGain();
    rumOut.gain.setValueAtTime(0, t);
    for (const f of [55, 110]) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, t);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.02, t);
      osc.connect(g);
      g.connect(rumFilt);
      osc.start(t);
    }
    rumFilt.connect(rumOut);
    rumOut.connect(music);
    this.rumOut = rumOut;
  }

  private triggerArp(sched: number, p: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const note = ARP_NOTES[this.arpIndex] ?? 220;
    this.arpIndex = (this.arpIndex + 1) % ARP_NOTES.length;
    const freq = note * (p > 0.6 ? 2 : 1);

    let best: ArpVoice | null = null;
    const voices = this.arpVoices;
    for (let i = 0; i < voices.length; i++) {
      const v = voices[i];
      if (v === undefined) continue;
      if (v.until <= sched) {
        best = v;
        break;
      }
      if (!best || v.until < best.until) best = v;
    }
    if (!best) return;

    const { osc, gain } = best;
    osc.frequency.cancelScheduledValues(sched);
    osc.frequency.setValueAtTime(freq, sched);
    // Sparser notes under Blackout.
    const peak = lerp(0.04, 0.1, p) * (1 - 0.4 * this.blackoutAmount);
    gain.gain.cancelScheduledValues(sched);
    gain.gain.setValueAtTime(gain.gain.value, sched);
    gain.gain.linearRampToValueAtTime(peak, sched + 0.04);
    gain.gain.exponentialRampToValueAtTime(0.0001, sched + 0.32);
    best.until = sched + 0.36;

    if (p > 0.5) this.duckSfx(sched, 0.5, 0.12);
  }

  /** Briefly dips the SFX bus under a music peak (subtle sidechain feel). */
  private duckSfx(sched: number, depth: number, dur: number): void {
    const sfx = this.sfxGain;
    if (!sfx) return;
    const cur = sfx.gain.value;
    sfx.gain.cancelScheduledValues(sched);
    sfx.gain.setValueAtTime(cur, sched);
    sfx.gain.linearRampToValueAtTime(cur * depth, sched + 0.02);
    sfx.gain.linearRampToValueAtTime(cur, sched + 0.02 + dur);
  }

  private loop(): void {
    this.rafId = requestAnimationFrame(() => this.loop());
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    let dt = now - this.lastMusicTime;
    this.lastMusicTime = now;
    if (!isFinite(dt) || dt <= 0 || dt > 0.25) dt = 0.016; // tab was hidden

    this.pressure = damp(this.pressure, this.pressureTarget, 2.5, dt);
    const p = clamp(this.pressure, 0, 1);

    this.blackoutAmount = damp(this.blackoutAmount, this.blackoutTarget, 2.0, dt);
    const b = clamp(this.blackoutAmount, 0, 1);

    this.musicDuck = damp(this.musicDuck, this.musicDuckTarget, 2.5, dt);
    const music = this.musicGain;
    if (music) music.gain.setTargetAtTime(this.musicBaseGain * this.musicDuck, now, 0.2);

    // Pad: quieter and much darker under Blackout.
    const padOut = this.padOut;
    if (padOut)
      padOut.gain.setTargetAtTime(lerp(0.005, 0.06, p) * (1 - 0.7 * b), now, 0.15);
    const padFilter = this.padFilter;
    if (padFilter)
      padFilter.frequency.setTargetAtTime(lerp(lerp(200, 6000, p), 450, b), now, 0.25);

    const tension = p > 0.4 ? (p - 0.4) / 0.6 : 0;
    const tensionGain = this.tensionGain;
    if (tensionGain)
      tensionGain.gain.setTargetAtTime(tension * 0.05 * (1 - 0.8 * b), now, 0.2);
    const tensionFilt = this.tensionFilt;
    if (tensionFilt)
      tensionFilt.frequency.setTargetAtTime(lerp(800, 7000, p), now, 0.25);

    const rumble = p > 0.8 ? (p - 0.8) / 0.2 : 0;
    const rumOut = this.rumOut;
    // Sub drone is forced up under Blackout even at low pressure.
    if (rumOut) rumOut.gain.setTargetAtTime(rumble * 0.04 + b * 0.05, now, 0.3);

    const interval = lerp(0.45, 0.11, p) * (1 + 1.6 * b);
    this.musicAccum += dt;
    while (this.musicAccum >= interval) {
      this.musicAccum -= interval;
      this.triggerArp(now + 0.06, p);
    }

    if (this.grindActive && now >= this.grindStopAt) {
      this.stopGrind(now);
    }
  }

  /* ------------------------------------------------------------------ internals */

  private startLoop(): void {
    this.stopLoop();
    const ctx = this.ctx;
    if (!ctx) return;
    this.lastMusicTime = ctx.currentTime;
    this.rafId = requestAnimationFrame(() => this.loop());
  }

  private stopLoop(): void {
    if (this.rafId >= 0) {
      cancelAnimationFrame(this.rafId);
      this.rafId = -1;
    }
  }

  private applySettings(settings: Settings): void {
    const master = this.masterGain;
    const music = this.musicGain;
    const sfx = this.sfxGain;
    if (master)
      master.gain.value = clamp(settings.volumeMaster * CONFIG.audio.master, 0, 1);
    if (music) {
      music.gain.value = clamp(settings.volumeMusic * CONFIG.audio.music, 0, 1);
      this.musicBaseGain = music.gain.value;
    }
    if (sfx) sfx.gain.value = clamp(settings.volumeSfx * CONFIG.audio.sfx, 0, 1);
  }
}
