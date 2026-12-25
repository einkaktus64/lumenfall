import { CONFIG, type Settings } from '../config';
import { clamp, angleTo } from '../util/math';

/** The intent snapshot the game loop reads each tick. */
export interface InputState {
  /** Movement axis in [-1, 1]. */
  moveX: number;
  /** Vertical axis in [-1, 1] (up = -1). */
  moveY: number;
  /** Edge: dash requested (consumed on read). */
  dashQueued: boolean;
  /** Dash direction (unit vector) when dashQueued. */
  dashX: number;
  dashY: number;
  /** Continuous: fast-fall held. */
  fastFall: boolean;
  /** Edge: wall kick requested. */
  wallKickQueued: boolean;
  /** Edge: power-up requested. */
  powerUpQueued: boolean;
}

/** A nearby rival for dash aim assist. */
export interface AssistTarget {
  x: number;
  y: number;
}

const KEY_MOVE: Record<string, [number, number]> = {
  KeyA: [-1, 0],
  ArrowLeft: [-1, 0],
  KeyD: [1, 0],
  ArrowRight: [1, 0],
  KeyW: [0, -1],
  ArrowUp: [0, -1],
  KeyS: [0, 1],
  ArrowDown: [0, 1],
};

const GAMEPAD_DEADZONE = 0.25;

/**
 * Unifies keyboard, gamepad and touch into one InputState.
 * Touch: left half = floating joystick (appears where the thumb lands),
 * right half = swipe-to-dash, tap = power-up, hold = fast-fall.
 * Left-handed mode swaps the halves.
 */
export class InputManager {
  private settings: Settings;

  private state: InputState = {
    moveX: 0,
    moveY: 0,
    dashQueued: false,
    dashX: 0,
    dashY: 1,
    fastFall: false,
    wallKickQueued: false,
    powerUpQueued: false,
  };

  private keysHeld = new Set<string>();
  private padPrev = new Set<number>();
  private paused = false;

  private targets: AssistTarget[] = [];
  private selfX = 0;
  private selfY = 0;
  private el: HTMLElement | null = null;

  // --- touch bookkeeping ---------------------------------------------
  private joyTouchId = -1;
  private joyX = 0;
  private joyY = 0; // joystick origin (px)
  private gestureId = -1;
  private gStartX = 0;
  private gStartY = 0;
  private gStartTime = 0;
  private gMoved = false;
  private gFalling = false;

  private listeners: Array<{
    el: HTMLElement | Window;
    type: string;
    fn: EventListener;
    opts?: AddEventListenerOptions;
  }> = [];

  constructor(settings: Settings) {
    this.settings = settings;
  }

  setSettings(s: Settings): void {
    this.settings = s;
  }

  setTargets(t: AssistTarget[]): void {
    this.targets = t;
  }

  /** The local player's arena position (for dash aim assist). */
  setSelfPos(x: number, y: number): void {
    this.selfX = x;
    this.selfY = y;
  }

  setPaused(p: boolean): void {
    this.paused = p;
    if (p) this.resetHeld();
  }

  /** Current intents; edge-triggered flags are cleared after this call. */
  poll(): InputState {
    if (!this.paused) this.pollGamepad();
    const s = { ...this.state };
    this.state.dashQueued = false;
    this.state.wallKickQueued = false;
    this.state.powerUpQueued = false;
    return s;
  }

  attach(el: HTMLElement): void {
    this.el = el;
    const on = (
      target: HTMLElement | Window,
      type: string,
      fn: EventListener,
      opts?: AddEventListenerOptions,
    ): void => {
      target.addEventListener(type, fn, opts);
      this.listeners.push({ el: target, type, fn, opts });
    };

    on(window, 'keydown', this.onKeyDown);
    on(window, 'keyup', this.onKeyUp);
    on(window, 'blur', () => this.resetHeld());

    // Touch listeners must be non-passive so preventDefault works
    // (blocks scroll/zoom/text-select inside the game surface).
    const touchOpts: AddEventListenerOptions = { passive: false };
    on(el, 'touchstart', this.onTouchStart, touchOpts);
    on(el, 'touchmove', this.onTouchMove, touchOpts);
    on(el, 'touchend', this.onTouchEnd, touchOpts);
    on(el, 'touchcancel', this.onTouchEnd, touchOpts);
  }

  dispose(): void {
    for (const l of this.listeners) l.el.removeEventListener(l.type, l.fn, l.opts);
    this.listeners = [];
    this.el = null;
    this.resetHeld();
  }

  // --- keyboard --------------------------------------------------------

  private onKeyDown = (e: Event): void => {
    if (this.paused) return;
    const ke = e as KeyboardEvent;
    if (KEY_MOVE[ke.code]) {
      this.keysHeld.add(ke.code);
      ke.preventDefault();
    } else if (ke.code === 'Space') {
      this.queueDash();
      ke.preventDefault();
    } else if (ke.code === 'ShiftLeft' || ke.code === 'ShiftRight') {
      this.state.fastFall = true;
      ke.preventDefault();
    } else if (ke.code === 'KeyQ') {
      this.state.wallKickQueued = true;
      ke.preventDefault();
    } else if (ke.code === 'KeyE') {
      this.state.powerUpQueued = true;
      ke.preventDefault();
    }
  };

  private onKeyUp = (e: Event): void => {
    const ke = e as KeyboardEvent;
    this.keysHeld.delete(ke.code);
    if (ke.code === 'ShiftLeft' || ke.code === 'ShiftRight') this.state.fastFall = false;
  };

  // --- gamepad ---------------------------------------------------------

  private pollGamepad(): void {
    const pads = navigator.getGamepads?.() ?? [];
    for (const pad of pads) {
      if (!pad || !pad.connected) continue;
      const dz = GAMEPAD_DEADZONE;
      const ax = pad.axes[0] ?? 0;
      const ay = pad.axes[1] ?? 0;
      if (Math.abs(ax) > dz || Math.abs(ay) > dz) {
        this.state.moveX = clamp((Math.abs(ax) - dz) / (1 - dz), -1, 1) * Math.sign(ax);
        this.state.moveY = clamp((Math.abs(ay) - dz) / (1 - dz), -1, 1) * Math.sign(ay);
      } else {
        this.state.moveX = 0;
        this.state.moveY = 0;
      }

      const pressed = (i: number): boolean => pad.buttons[i]?.pressed ?? false;
      const wasPressed = (i: number): boolean => this.padPrev.has(i);

      if (pressed(0) && !wasPressed(0)) this.queueDash(); // A / cross
      if (pressed(2) && !wasPressed(2)) this.state.wallKickQueued = true; // X / square
      if (pressed(3) && !wasPressed(3)) this.state.powerUpQueued = true; // Y / triangle
      this.state.fastFall = pressed(1) || pressed(6) || pressed(7); // B, LB, RT

      this.padPrev.clear();
      for (let i = 0; i < pad.buttons.length; i++) {
        if (pressed(i)) this.padPrev.add(i);
      }
    }
  }

  private queueDash(): void {
    const dir = this.currentMoveDir();
    this.state.dashQueued = true;
    this.state.dashX = dir.x;
    this.state.dashY = dir.y;
    this.aimAssistDash(dir);
  }

  /** Movement held right now (keyboard or gamepad), as a unit vector. */
  private currentMoveDir(): { x: number; y: number } {
    let kx = 0;
    let ky = 0;
    for (const code of this.keysHeld) {
      const v = KEY_MOVE[code];
      if (v) {
        kx += v[0];
        ky += v[1];
      }
    }
    const mx = kx !== 0 ? kx : this.state.moveX;
    const my = ky !== 0 ? ky : this.state.moveY;
    const len = Math.hypot(mx, my);
    if (len < 0.01) return { x: 0, y: 1 }; // default: dash downward
    return { x: mx / len, y: my / len };
  }

  /**
   * Light aim assist: if a rival sits within ASSIST_RANGE and the dash
   * direction is within 60° of them, blend the direction toward the rival.
   */
  private aimAssistDash(dir: { x: number; y: number }): void {
    const ASSIST_RANGE = 260;
    let best: AssistTarget | null = null;
    let bestD = ASSIST_RANGE;
    for (const t of this.targets) {
      const d = Math.hypot(t.x - this.selfX, t.y - this.selfY);
      if (d < bestD) {
        bestD = d;
        best = t;
      }
    }
    if (!best) return;
    const toRival = angleTo(this.selfX, this.selfY, best.x, best.y);
    const dashAng = Math.atan2(dir.y, dir.x);
    let delta = toRival - dashAng;
    while (delta > Math.PI) delta -= Math.PI * 2;
    while (delta < -Math.PI) delta += Math.PI * 2;
    if (Math.abs(delta) > Math.PI / 3) return; // rival not "ahead" of the dash
    const k = clamp(this.settings.sensitivity, 0, 2) * CONFIG.input.aimAssist * 0.5;
    const bx = dir.x * (1 - k) + Math.cos(toRival) * k;
    const by = dir.y * (1 - k) + Math.sin(toRival) * k;
    const len = Math.hypot(bx, by) || 1;
    this.state.dashX = bx / len;
    this.state.dashY = by / len;
  }

  // --- touch -----------------------------------------------------------

  /** Split point: joystick half is left by default, right if left-handed. */
  private splitX(el: HTMLElement): number {
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2;
    return this.settings.leftHanded ? r.left + r.width * 0.35 : x;
  }

  private onTouchStart = (e: Event): void => {
    const te = e as TouchEvent;
    e.preventDefault();
    if (this.paused) return;
    const split = this.splitX(te.target instanceof HTMLElement ? te.target : (this.el as HTMLElement));

    for (let i = 0; i < te.changedTouches.length; i++) {
      const t = te.changedTouches[i] as Touch;
      const onJoySide = this.settings.leftHanded
        ? t.clientX > split
        : t.clientX <= split;

      if (onJoySide && this.joyTouchId === -1) {
        // Claim the joystick where the thumb landed.
        this.joyTouchId = t.identifier;
        this.joyX = t.clientX;
        this.joyY = t.clientY;
        this.state.moveX = 0;
        this.state.moveY = 0;
      } else if (this.gestureId === -1) {
        // Gesture touch on the action half.
        this.gestureId = t.identifier;
        this.gStartX = t.clientX;
        this.gStartY = t.clientY;
        this.gStartTime = performance.now() / 1000;
        this.gMoved = false;
        this.gFalling = false;
        this.state.fastFall = false;
      }
    }
  };

  private onTouchMove = (e: Event): void => {
    const te = e as TouchEvent;
    e.preventDefault();
    if (this.paused) return;

    for (let i = 0; i < te.changedTouches.length; i++) {
      const t = te.changedTouches[i] as Touch;

      if (t.identifier === this.joyTouchId) {
        const radius = CONFIG.input.joystickRadius * this.settings.controlSize;
        const sens = clamp(this.settings.sensitivity, 0, 2);
        const dx = t.clientX - this.joyX;
        const dy = t.clientY - this.joyY;
        const len = Math.hypot(dx, dy);
        if (len < radius * 0.15) {
          this.state.moveX = 0;
          this.state.moveY = 0;
        } else {
          const k = clamp((len / radius) * sens, 0, 1);
          this.state.moveX = (dx / len) * k;
          this.state.moveY = (dy / len) * k;
        }
      } else if (t.identifier === this.gestureId) {
        const dx = t.clientX - this.gStartX;
        const dy = t.clientY - this.gStartY;
        const dist = Math.hypot(dx, dy);
        const held = performance.now() / 1000 - this.gStartTime;
        if (dist >= CONFIG.input.swipeThreshold) {
          this.gMoved = true;
          // Swipe dash: queue immediately on first crossing.
          if (!this.gFalling) this.queueSwipeDash(dx, dy);
        } else if (held >= CONFIG.input.holdThreshold) {
          // Held without moving: fast-fall.
          this.gFalling = true;
          this.state.fastFall = true;
        }
      }
    }
  };

  private onTouchEnd = (e: Event): void => {
    const te = e as TouchEvent;
    e.preventDefault();

    for (let i = 0; i < te.changedTouches.length; i++) {
      const t = te.changedTouches[i] as Touch;

      if (t.identifier === this.joyTouchId) {
        this.joyTouchId = -1;
        this.state.moveX = 0;
        this.state.moveY = 0;
      } else if (t.identifier === this.gestureId) {
        this.gestureId = -1;
        const dx = t.clientX - this.gStartX;
        const dy = t.clientY - this.gStartY;
        const dist = Math.hypot(dx, dy);
        const held = performance.now() / 1000 - this.gStartTime;

        if (!this.gMoved && !this.gFalling && dist < CONFIG.input.swipeThreshold && held < CONFIG.input.holdThreshold) {
          // Quick tap: power-up.
          this.state.powerUpQueued = true;
        }
        this.gFalling = false;
        this.state.fastFall = false;
      }
    }
  };

  /** Swipe gesture → dash along the swipe vector (aim-assisted). */
  private queueSwipeDash(dx: number, dy: number): void {
    const len = Math.hypot(dx, dy) || 1;
    const dir = { x: dx / len, y: dy / len };
    this.state.dashQueued = true;
    this.state.dashX = dir.x;
    this.state.dashY = dir.y;
    this.aimAssistDash(dir);
  }

  /** Clear held keys/touches (called on pause, blur and match teardown). */
  resetHeld(): void {
    this.keysHeld.clear();
    this.padPrev.clear();
    this.joyTouchId = -1;
    this.gestureId = -1;
    this.gFalling = false;
    this.state.moveX = 0;
    this.state.moveY = 0;
    this.state.fastFall = false;
  }
}