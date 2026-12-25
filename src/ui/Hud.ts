import { CONFIG, COLORS } from '../config';
import { type WorldSnapshot, type PowerUpType, POWERUP_LABELS } from '../types';

/** Z-index for the HUD overlay, above the Pixi canvas (which has no z-index). */
const HUD_Z = 50;

/** DOM id prefix used by every element this module creates. */
const PFX = 'lf-hud';

/** Convert a 0xRRGGBB color number to a CSS hex string. */
function colorHex(value: number): string {
  return '#' + (value >>> 0).toString(16).padStart(6, '0');
}

/** Player seat color, guarded against out-of-range seats. */
function seatColor(seat: number): string {
  const sparks = COLORS.sparks;
  const idx = Math.max(0, Math.min(seat, sparks.length - 1));
  return colorHex(sparks[idx] ?? 0xffffff);
}

/** Cached display values; updateHud only touches the DOM when a value changes. */
interface RankingEntry {
  name: string;
  score: number;
  seat: number;
}

interface CachedValues {
  light: number | null;
  combo: number | null;
  timer: string | null;
  timerWarn: boolean | null;
  phase: string | null;
  shadow: boolean | null;
  powerup: string | null;
  ranking: Map<string, RankingEntry>;
}

/** Injected, self-contained styles (scoped to the PFX prefix). */
const STYLES = `
#${PFX} {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: ${HUD_Z};
  color: #e8eaf2;
  font-family: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
  font-size: 12px;
  line-height: 1.2;
  padding:
    env(safe-area-inset-top)
    env(safe-area-inset-right)
    env(safe-area-inset-bottom)
    env(safe-area-inset-left);
  box-sizing: border-box;
  overflow: hidden;
}
#${PFX} * {
  pointer-events: none;
  user-select: none;
  -webkit-user-select: none;
  box-sizing: border-box;
}
#${PFX} .lf-interactive {
  pointer-events: auto;
}
#${PFX} .panel {
  position: absolute;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
}
#${PFX} .top-left { top: 10px; left: 10px; }
#${PFX} .top-center { top: 10px; left: 50%; transform: translateX(-50%); }
#${PFX} .top-right { top: 10px; right: 10px; }
#${PFX} .bottom-left { bottom: 10px; left: 10px; }
#${PFX} .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
#${PFX} .label {
  font-size: 10px;
  text-transform: uppercase;
  letter-spacing: 0.12em;
  color: #8a93a8;
  opacity: 0.9;
}
#${PFX} .value { font-size: 18px; font-weight: 700; }

/* match timer */
#${PFX} .timer { font-size: 26px; font-weight: 800; }
#${PFX} .timer.warn { color: #ff4d4d; animation: lf-pulse 1.2s infinite; }
@keyframes lf-pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.55; }
}

/* phase badge */
#${PFX} .badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 8px;
  border-radius: 999px;
  background: rgba(15, 20, 30, 0.6);
  border: 1px solid rgba(255, 255, 255, 0.12);
  font-size: 11px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  color: #cbd5e1;
}

/* shadow warning pill */
#${PFX} .shadow-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 10px;
  border-radius: 999px;
  background: rgba(120, 40, 60, 0.8);
  border: 1px solid rgba(255, 60, 80, 0.5);
  color: #ffb8b8;
  font-size: 11px;
  font-weight: 800;
  text-transform: uppercase;
  letter-spacing: 0.14em;
  box-shadow: 0 0 14px rgba(255, 60, 80, 0.35);
  animation: lf-pulse 1s infinite;
}

/* light bar */
#${PFX} .bar-track {
  width: 150px;
  height: 10px;
  border-radius: 6px;
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid rgba(255, 255, 255, 0.12);
  overflow: hidden;
  position: relative;
}
#${PFX} .bar-fill {
  position: absolute;
  inset: 0;
  height: 100%;
  border-radius: 6px;
  transition: width 0.15s ease, background-color 0.2s ease;
}
#${PFX} .bar-tick {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 2px;
  transform: translateX(-50%);
  background: #ffffff;
  opacity: 0.45;
  border-radius: 1px;
  pointer-events: none;
}

/* combo counter */
#${PFX} .combo {
  font-size: 34px;
  font-weight: 900;
  color: #ffe66d;
  text-shadow: 0 0 18px rgba(255, 230, 109, 0.45);
  transition: transform 0.12s ease, opacity 0.25s ease;
  transform-origin: center;
}
#${PFX} .combo.drop {
  animation: lf-combo-drop 0.5s ease-out;
}
@keyframes lf-combo-drop {
  0% { transform: scale(1.35); opacity: 1; }
  100% { transform: scale(1); opacity: 0.35; }
}
#${PFX} .combo.zero { color: #8a93a8; text-shadow: none; }

/* power-up slot */
#${PFX} .powerup {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
}
#${PFX} .powerup-slot {
  width: 44px;
  height: 44px;
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid rgba(255, 255, 255, 0.12);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 20px;
  color: #cbd5e1;
}
#${PFX} .powerup-slot.active {
  background: rgba(255, 209, 102, 0.15);
  border-color: rgba(255, 209, 102, 0.55);
  color: #ffe66d;
  box-shadow: 0 0 16px rgba(255, 209, 102, 0.35);
}
#${PFX} .powerup-label { font-size: 10px; color: #8a93a8; text-align: center; }

/* mini ranking */
#${PFX} .ranking { width: 170px; }
#${PFX} .ranking-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 6px;
  border-radius: 6px;
  font-size: 12px;
  font-weight: 700;
}
#${PFX} .ranking-row:hover { background: rgba(255, 255, 255, 0.04); }
#${PFX} .ranking-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex-shrink: 0;
  box-shadow: 0 0 8px currentColor;
}
#${PFX} .ranking-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; opacity: 0.9; }
#${PFX} .ranking-score { font-variant-numeric: tabular-nums; opacity: 0.8; }

/* Responsive polish: scale fonts and tighten the light bar on small portrait
   screens so panels never overlap at 390x844 or 360x640 viewports. The
   absolute panel tops are already safe at those sizes; this block scales the
   typography and bar width down instead of moving panels into each other. */
@media (max-width: 375px), (max-height: 660px) {
  #${PFX} { font-size: 11px; }
  #${PFX} .timer { font-size: clamp(20px, 5.5vw, 26px); }
  #${PFX} .combo { font-size: clamp(26px, 7vw, 34px); }
  #${PFX} .value { font-size: clamp(13px, 3.5vw, 18px); }
  #${PFX} .label { font-size: 9px; }
  #${PFX} .bar-track { width: clamp(110px, 28vw, 150px); }
  #${PFX} .panel { gap: 4px; }
  #${PFX} .ranking { width: clamp(140px, 38vw, 170px); }
  #${PFX} .powerup-slot { width: 38px; height: 38px; font-size: 18px; }
}
`;

let styleInjected = false;

function ensureStyles(root: HTMLElement): void {
  if (styleInjected) return;
  const existing = document.getElementById(`${PFX}-styles`);
  if (existing) {
    styleInjected = true;
    return;
  }
  const style = document.createElement('style');
  style.id = `${PFX}-styles`;
  style.textContent = STYLES;
  (root.ownerDocument.head ?? root.ownerDocument.documentElement).appendChild(style);
  styleInjected = true;
}

/**
 * In-game DOM HUD overlay.
 *
 * The root container uses `pointer-events: none` so it never steals touches
 * from the game canvas. Individual interactive elements opt back in with
 * `pointer-events: auto` via the `.lf-interactive` class (none in the base
 * HUD, but the hook exists for future buttons).
 *
 * updateHud is throttled by value: the DOM is only mutated when a displayed
 * value actually changes.
 */
export class Hud {
  private readonly container: HTMLElement;

  private readonly elTimer: HTMLElement;
  private readonly elPhase: HTMLElement;
  private readonly elShadow: HTMLElement;
  private readonly elLightValue: HTMLElement;
  private readonly elLightFill: HTMLElement;
  private readonly elLightTick: HTMLElement;
  private readonly elCombo: HTMLElement;
  private readonly elPowerSlot: HTMLElement;
  private readonly elPowerLabel: HTMLElement;
  private readonly elRanking: HTMLElement;

  private readonly names = new Map<string, string>();
  private readonly last: CachedValues = {
    light: null,
    combo: null,
    timer: null,
    timerWarn: null,
    phase: null,
    shadow: null,
    powerup: null,
    ranking: new Map(),
  };

  private comboDropTimer: number | null = null;

  constructor(root: HTMLElement) {
    ensureStyles(root);

    this.container = document.createElement('div');
    this.container.id = PFX;
    root.appendChild(this.container);

    // --- match timer (top center) ---
    this.elTimer = this._mk('div', 'timer mono', `${PFX}-timer`);
    const timerWrap = this._mk('div', 'panel top-center');
    timerWrap.appendChild(this.elTimer);
    this.container.appendChild(timerWrap);

    // --- phase badge (below timer) ---
    this.elPhase = this._mk('div', 'badge', `${PFX}-phase`);
    this.elPhase.style.display = 'none';
    const phaseWrap = this._mk('div', 'panel top-center');
    phaseWrap.style.top = '56px';
    phaseWrap.appendChild(this.elPhase);
    this.container.appendChild(phaseWrap);

    // --- light bar + value (top left) ---
    this.elLightValue = this._mk('div', 'value mono', `${PFX}-light-value`);
    this.elLightFill = this._mk('div', 'bar-fill', `${PFX}-light-fill`);
    this.elLightTick = this._mk('div', 'bar-tick', `${PFX}-light-tick`);
    const barTrack = this._mk('div', 'bar-track', `${PFX}-light-track`);
    barTrack.appendChild(this.elLightFill);
    barTrack.appendChild(this.elLightTick);
    const lightLabel = this._mk('div', 'label', `${PFX}-light-label`);
    lightLabel.textContent = 'LIGHT';
    const lightPanel = this._mk('div', 'panel top-left');
    lightPanel.appendChild(lightLabel);
    lightPanel.appendChild(barTrack);
    lightPanel.appendChild(this.elLightValue);
    this.container.appendChild(lightPanel);

    // --- combo counter (below light bar) ---
    this.elCombo = this._mk('div', 'combo zero', `${PFX}-combo`);
    this.elCombo.textContent = '0';
    const comboPanel = this._mk('div', 'panel top-left');
    comboPanel.style.top = '118px';
    comboPanel.appendChild(this.elCombo);
    this.container.appendChild(comboPanel);

    // --- power-up slot + label (top right) ---
    this.elPowerSlot = this._mk('div', 'powerup-slot', `${PFX}-power-slot`);
    this.elPowerLabel = this._mk('div', 'powerup-label', `${PFX}-power-label`);
    this.elPowerLabel.textContent = '-';
    const powerPanel = this._mk('div', 'panel top-right');
    powerPanel.appendChild(this.elPowerSlot);
    powerPanel.appendChild(this.elPowerLabel);
    this.container.appendChild(powerPanel);

    // --- shadow warning pill (below power-up slot) ---
    this.elShadow = this._mk('div', 'shadow-pill', `${PFX}-shadow`);
    this.elShadow.textContent = 'SHADOW';
    this.elShadow.style.display = 'none';
    const shadowWrap = this._mk('div', 'panel top-right');
    shadowWrap.style.top = '110px';
    shadowWrap.appendChild(this.elShadow);
    this.container.appendChild(shadowWrap);

    // --- mini ranking (bottom left) ---
    this.elRanking = this._mk('div', 'ranking', `${PFX}-ranking`);
    const rankLabel = this._mk('div', 'label', `${PFX}-rank-label`);
    rankLabel.textContent = 'RANKING';
    const rankingPanel = this._mk('div', 'panel bottom-left');
    rankingPanel.appendChild(rankLabel);
    rankingPanel.appendChild(this.elRanking);
    this.container.appendChild(rankingPanel);
  }

  private _mk(tag: string, className: string, id?: string): HTMLElement {
    const el = document.createElement(tag);
    el.className = className;
    if (id) el.id = id;
    return el;
  }

  /** Associate a player id with a display name (used by ranking & results). */
  registerPlayer(id: string, name: string): void {
    this.names.set(id, name);
  }

  private formatTime(seconds: number): string {
    const total = Math.max(0, Math.floor(seconds));
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${m}:${s.toString().padStart(2, '0')}`;
  }

  private multiplierFromCombo(combo: number): number {
    const max = CONFIG.combo.maxMultiplier;
    // Score multiplier tier derived from combo; ranges 1 .. maxMultiplier.
    return 1 + Math.min(max - 1, Math.floor(combo / Math.max(1, CONFIG.combo.window / 2)));
  }

  /** Format a displayed number consistently: integers only, no float noise. */
  private _fmt(n: number): string {
    return String(Math.round(n));
  }

  /**
   * Apply a `WorldSnapshot` to the HUD. Called every frame; only mutates the
   * DOM when a displayed value actually changes.
   */
  updateHud(snapshot: WorldSnapshot, localId: string): void {
    const local = snapshot.players.find((p) => p.id === localId);
    const remaining = Math.max(0, CONFIG.sim.matchSeconds - snapshot.elapsed);
    const timerText = this.formatTime(remaining);
    const warn = remaining < 30;

    // match timer
    if (this.last.timer !== timerText) {
      this.elTimer.textContent = timerText;
      this.last.timer = timerText;
    }
    if (this.last.timerWarn !== warn) {
      this.elTimer.classList.toggle('warn', warn);
      this.last.timerWarn = warn;
    }

    // phase badge
    const phaseText = snapshot.phase.toUpperCase();
    const phaseTText =
      snapshot.phaseT > 0 ? `· ${Math.ceil(snapshot.phaseT)}s` : '';
    const phaseCombined = phaseTText ? `${phaseText} ${phaseTText}` : phaseText;
    const phaseVisible = snapshot.phaseT > 0;
    if (this.last.phase !== phaseCombined) {
      this.elPhase.textContent = phaseCombined;
      this.last.phase = phaseCombined;
    }
    if (this.elPhase.style.display !== (phaseVisible ? 'inline-flex' : 'none')) {
      this.elPhase.style.display = phaseVisible ? 'inline-flex' : 'none';
    }

    if (local) {
      // light bar
      const light = Math.max(0, Math.min(100, Math.floor(local.light)));
      const lightColor = seatColor(local.seat);

      if (this.last.light !== light) {
        this.elLightValue.textContent = this._fmt(light);
        this.elLightFill.style.backgroundColor = lightColor;
        this.elLightFill.style.width = `${light}%`;
        this.last.light = light;
      } else {
        if (this.elLightFill.style.width !== `${light}%`) {
          this.elLightFill.style.width = `${light}%`;
        }
        if (this.elLightFill.style.backgroundColor !== lightColor) {
          this.elLightFill.style.backgroundColor = lightColor;
        }
      }

      // multiplier tick mark on the light bar
      const mult = this.multiplierFromCombo(local.combo);
      const maxMult = CONFIG.combo.maxMultiplier;
      const tickPct = maxMult > 1 ? ((mult - 1) / (maxMult - 1)) * 100 : 0;
      if (this.elLightTick.style.left !== `${tickPct}%`) {
        this.elLightTick.style.left = `${tickPct}%`;
      }

      // combo counter
      const combo = Math.max(0, Math.floor(local.combo));
      const comboChanged = this.last.combo !== combo;
      const comboDropped =
        comboChanged && this.last.combo !== null && combo < this.last.combo;
      if (comboChanged) {
        this.elCombo.textContent = this._fmt(combo);
        this.elCombo.classList.toggle('zero', combo === 0);
        this.last.combo = combo;
      }
      if (comboDropped) {
        this._triggerComboDrop();
      }

      // power-up slot
      const held: PowerUpType | null = local.powerup;
      const powerText = held ? POWERUP_LABELS[held] : '-';
      if (this.last.powerup !== powerText) {
        this.elPowerSlot.classList.toggle('active', held !== null);
        this.elPowerSlot.textContent = held ? held.slice(0, 1).toUpperCase() : '·';
        this.elPowerLabel.textContent = powerText;
        this.last.powerup = powerText;
      }

      // shadow warning
      if (this.last.shadow !== local.shadow) {
        this.elShadow.style.display = local.shadow ? 'inline-flex' : 'none';
        this.last.shadow = local.shadow;
      }
    }

    // mini ranking (top scores by score)
    const ranked = [...snapshot.players]
      .sort((a, b) => b.score - a.score)
      .slice(0, 5);
    const next = new Map<string, RankingEntry>();
    let changed = this.last.ranking.size !== ranked.length;
    for (const p of ranked) {
      const name = this.names.get(p.id) ?? `Player ${p.id.slice(-4)}`;
      const entry: RankingEntry = { name, score: p.score, seat: p.seat };
      next.set(p.id, entry);
      const prev = this.last.ranking.get(p.id);
      if (!prev || prev.name !== name || prev.score !== p.score || prev.seat !== p.seat) {
        changed = true;
      }
    }
    if (changed) {
      this.last.ranking = next;
      this._renderRanking(next);
    }
  }

  private _triggerComboDrop(): void {
    this.elCombo.classList.add('drop');
    if (this.comboDropTimer !== null) {
      cancelAnimationFrame(this.comboDropTimer);
    }
    this.comboDropTimer = requestAnimationFrame(() => {
      this.elCombo.classList.remove('drop');
      this.comboDropTimer = null;
    });
  }

  private _renderRanking(rows: Map<string, RankingEntry>): void {
    this.elRanking.textContent = '';
    let place = 1;
    for (const entry of rows.values()) {
      const row = this._mk('div', 'ranking-row', `${PFX}-rank-${place}`);
      const dot = this._mk('div', 'ranking-dot');
      dot.style.backgroundColor = seatColor(entry.seat);
      const name = this._mk('span', 'ranking-name');
      name.textContent = entry.name;
      const score = this._mk('span', 'ranking-score');
      score.textContent = this._fmt(entry.score);
      row.appendChild(dot);
      row.appendChild(name);
      row.appendChild(score);
      this.elRanking.appendChild(row);
      place += 1;
    }
  }

  dispose(): void {
    if (this.comboDropTimer !== null) {
      cancelAnimationFrame(this.comboDropTimer);
      this.comboDropTimer = null;
    }
    this.container.remove();
    this.names.clear();
  }
}
