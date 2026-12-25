import {
  DEFAULT_SETTINGS,
  loadSettings,
  saveSettings,
  type Settings,
} from '../config';

/** Z-index for the settings overlay, above the HUD (50) and below results (60). */
const SETTINGS_Z = 55;

/** DOM id prefix used by every element this module creates. */
const PFX = 'lf-settings';

/** Injected, self-contained styles (scoped to the PFX prefix). */
const STYLES = `
#${PFX} {
  position: fixed;
  inset: 0;
  z-index: ${SETTINGS_Z};
  display: flex;
  align-items: center;
  justify-content: center;
  flex-direction: column;
  color: #e8eaf2;
  font-family: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
  background: rgba(5, 6, 10, 0.85);
  backdrop-filter: blur(6px);
  -webkit-backdrop-filter: blur(6px);
  padding:
    env(safe-area-inset-top)
    env(safe-area-inset-right)
    env(safe-area-inset-bottom)
    env(safe-area-inset-left);
  box-sizing: border-box;
  pointer-events: auto;
}
#${PFX}.hidden { display: none !important; }
#${PFX} * { user-select: none; -webkit-user-select: none; box-sizing: border-box; }
#${PFX} .glass {
  background: rgba(15, 20, 30, 0.72);
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 16px;
  padding: 22px 26px;
  box-shadow: 0 20px 50px rgba(0, 0, 0, 0.5);
  width: min(360px, 92vw);
  max-height: 92vh;
  overflow-y: auto;
  pointer-events: auto;
}
#${PFX} .title {
  font-size: 20px;
  font-weight: 900;
  letter-spacing: 0.06em;
  text-align: center;
  margin: 0 0 6px 0;
  color: #ffe66d;
  text-shadow: 0 0 20px rgba(255, 230, 109, 0.35);
}
#${PFX} .subtitle {
  font-size: 12px;
  text-align: center;
  color: #8a93a8;
  margin: 0 0 20px 0;
}
#${PFX} .field { margin: 0 0 16px 0; }
#${PFX} .field:last-child { margin-bottom: 0; }
#${PFX} .field-label {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 11px;
  font-weight: 800;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  color: #cbd5e1;
  margin: 0 0 8px 0;
}
#${PFX} .field-value {
  font-size: 12px;
  color: #00f5d4;
  font-variant-numeric: tabular-nums;
  font-weight: 700;
}
#${PFX} input[type=range] {
  width: 100%;
  height: 6px;
  -webkit-appearance: none;
  appearance: none;
  background: rgba(255, 255, 255, 0.1);
  border-radius: 3px;
  outline: none;
  pointer-events: auto;
}
#${PFX} input[type=range]::-webkit-slider-thumb {
  -webkit-appearance: none;
  appearance: none;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: #00f5d4;
  border: 2px solid #05060a;
  cursor: pointer;
  pointer-events: auto;
}
#${PFX} .toggle {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 10px 0;
  border-bottom: 1px solid rgba(255, 255, 255, 0.06);
  pointer-events: auto;
}
#${PFX} .toggle:last-child { border-bottom: none; }
#${PFX} .toggle-label { font-size: 13px; color: #e8eaf2; }
#${PFX} .toggle-switch {
  position: relative;
  width: 44px;
  height: 24px;
  pointer-events: auto;
}
#${PFX} .toggle-switch input { opacity: 0; width: 0; height: 0; margin: 0; }
#${PFX} .slider {
  position: absolute;
  inset: 0;
  background: rgba(255, 255, 255, 0.15);
  border-radius: 999px;
  transition: background 0.2s;
  cursor: pointer;
}
#${PFX} .slider:before {
  content: '';
  position: absolute;
  height: 18px;
  width: 18px;
  left: 3px;
  top: 3px;
  background: #ffffff;
  border-radius: 50%;
  transition: transform 0.2s;
}
#${PFX} input:checked + .slider { background: #00f5d4; }
#${PFX} input:checked + .slider:before { transform: translateX(20px); }
#${PFX} .select {
  width: 100%;
  padding: 8px 10px;
  border-radius: 10px;
  border: 1px solid rgba(255, 255, 255, 0.25);
  background: rgba(15, 20, 30, 0.5);
  color: #e8eaf2;
  font-size: 13px;
  font-weight: 600;
  pointer-events: auto;
  appearance: none;
  -webkit-appearance: none;
  cursor: pointer;
}
#${PFX} .buttons { display: flex; gap: 10px; justify-content: center; margin-top: 8px; }
#${PFX} button {
  pointer-events: auto;
  appearance: none;
  border: none;
  border-radius: 10px;
  padding: 10px 20px;
  font-size: 14px;
  font-weight: 800;
  text-transform: uppercase;
  letter-spacing: 0.12em;
  cursor: pointer;
  transition: transform 0.05s ease, opacity 0.15s ease;
}
#${PFX} button:active { transform: scale(0.96); }
#${PFX} .btn-done {
  background: #00f5d4;
  color: #05060a;
  flex: 1;
}
#${PFX} .btn-reset {
  background: transparent;
  border: 1px solid rgba(255, 255, 255, 0.35);
  color: #e8eaf2;
  flex: 1;
}

/* Small-screen tweaks for the settings sheet. */
@media (max-width: 375px) {
  #${PFX} .glass { padding: 16px 18px; width: min(320px, 96vw); }
  #${PFX} .title { font-size: 18px; }
  #${PFX} .field { margin-bottom: 14px; }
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
 * Settings screen overlay.
 *
 * The container uses `pointer-events: auto` because this is a blocking modal
 * (no game interaction should happen while it is open). Sliders, toggles and
 * buttons are the only interactive zones; they are intentional touch targets.
 *
 * Every control writes back to the persisted `Settings` object via
 * `saveSettings` and notifies `onChange` so the shell (renderer/input/audio)
 * can re-apply live.
 */
export class SettingsScreen {
  public onChange?: (s: Settings) => void;

  private readonly container: HTMLElement;
  private settings: Settings;

  // sliders
  private readonly elSens: HTMLInputElement;
  private readonly elSensValue: HTMLElement;
  private readonly elSize: HTMLInputElement;
  private readonly elSizeValue: HTMLElement;
  private readonly elMaster: HTMLInputElement;
  private readonly elMasterValue: HTMLElement;
  private readonly elMusic: HTMLInputElement;
  private readonly elMusicValue: HTMLElement;
  private readonly elSfx: HTMLInputElement;
  private readonly elSfxValue: HTMLElement;
  // toggles
  private readonly elLeftHanded: HTMLInputElement;
  private readonly elShake: HTMLInputElement;
  private readonly elFlashing: HTMLInputElement;
  private readonly elHaptics: HTMLInputElement;
  // preset
  private readonly elQuality: HTMLSelectElement;
  // buttons
  private readonly elBtnDone: HTMLButtonElement;
  private readonly elBtnReset: HTMLButtonElement;
  private readonly elGlass: HTMLElement;

  constructor(root: HTMLElement) {
    ensureStyles(root);

    this.settings = loadSettings();

    this.container = document.createElement('div');
    this.container.id = PFX;
    this.container.classList.add('hidden');
    root.appendChild(this.container);

    this.elGlass = document.createElement('div');
    this.elGlass.className = 'glass';
    this.container.appendChild(this.elGlass);

    const title = document.createElement('h2');
    title.className = 'title';
    title.textContent = 'SETTINGS';
    this.elGlass.appendChild(title);

    const subtitle = document.createElement('p');
    subtitle.className = 'subtitle';
    subtitle.textContent = 'Tweak touch, audio and visuals. Changes save live.';
    this.elGlass.appendChild(subtitle);

    // --- sensitivity ---
    {
      const field = this._field('Touch sensitivity');
      this.elSens = this._slider(0.5, 1.5, 0.05, this.settings.sensitivity);
      this.elSensValue = document.createElement('span');
      this.elSensValue.className = 'field-value';
      field.querySelector('.field-label')!.appendChild(this.elSensValue);
      field.appendChild(this.elSens);
      this._bindSlider(this.elSens, 'sensitivity', (v) => v.toFixed(2));
      this.elGlass.appendChild(field);
    }

    // --- control size ---
    {
      const field = this._field('Control size');
      this.elSize = this._slider(0.7, 1.4, 0.05, this.settings.controlSize);
      this.elSizeValue = document.createElement('span');
      this.elSizeValue.className = 'field-value';
      field.querySelector('.field-label')!.appendChild(this.elSizeValue);
      field.appendChild(this.elSize);
      this._bindSlider(this.elSize, 'controlSize', (v) => v.toFixed(2));
      this.elGlass.appendChild(field);
    }

    // --- toggles ---
    this.elLeftHanded = this._toggle('Left handed', 'leftHanded');
    this.elShake = this._toggle('Reduce shake', 'reduceShake');
    this.elFlashing = this._toggle('Reduce flashing', 'reduceFlashing');
    this.elHaptics = this._toggle('Haptics', 'haptics');

    // --- volumes ---
    {
      const field = this._field('Master volume');
      this.elMaster = this._slider(0, 1, 0.05, this.settings.volumeMaster);
      this.elMasterValue = document.createElement('span');
      this.elMasterValue.className = 'field-value';
      field.querySelector('.field-label')!.appendChild(this.elMasterValue);
      field.appendChild(this.elMaster);
      this._bindSlider(this.elMaster, 'volumeMaster', (v) => `${Math.round(v * 100)}%`);
      this.elGlass.appendChild(field);
    }
    {
      const field = this._field('Music volume');
      this.elMusic = this._slider(0, 1, 0.05, this.settings.volumeMusic);
      this.elMusicValue = document.createElement('span');
      this.elMusicValue.className = 'field-value';
      field.querySelector('.field-label')!.appendChild(this.elMusicValue);
      field.appendChild(this.elMusic);
      this._bindSlider(this.elMusic, 'volumeMusic', (v) => `${Math.round(v * 100)}%`);
      this.elGlass.appendChild(field);
    }
    {
      const field = this._field('SFX volume');
      this.elSfx = this._slider(0, 1, 0.05, this.settings.volumeSfx);
      this.elSfxValue = document.createElement('span');
      this.elSfxValue.className = 'field-value';
      field.querySelector('.field-label')!.appendChild(this.elSfxValue);
      field.appendChild(this.elSfx);
      this._bindSlider(this.elSfx, 'volumeSfx', (v) => `${Math.round(v * 100)}%`);
      this.elGlass.appendChild(field);
    }

    // --- quality preset ---
    {
      const field = this._field('Quality preset');
      const labelWrap = field.querySelector('.field-label')!;
      this.elQuality = document.createElement('select');
      this.elQuality.className = 'select';
      for (const q of ['auto', 'low', 'medium', 'high'] as const) {
        const opt = document.createElement('option');
        opt.value = q;
        opt.textContent = q.charAt(0).toUpperCase() + q.slice(1);
        if (q === this.settings.quality) opt.selected = true;
        this.elQuality.appendChild(opt);
      }
      this.elQuality.addEventListener('change', () => {
        this._set('quality', this.elQuality.value as Settings['quality']);
      });
      labelWrap.appendChild(this.elQuality);
      this.elGlass.appendChild(field);
    }

    // --- buttons ---
    const buttons = document.createElement('div');
    buttons.className = 'buttons';
    this.elBtnDone = document.createElement('button');
    this.elBtnDone.type = 'button';
    this.elBtnDone.className = 'btn-done';
    this.elBtnDone.textContent = 'Done';
    this.elBtnReset = document.createElement('button');
    this.elBtnReset.type = 'button';
    this.elBtnReset.className = 'btn-reset';
    this.elBtnReset.textContent = 'Reset defaults';
    buttons.appendChild(this.elBtnDone);
    buttons.appendChild(this.elBtnReset);
    this.elGlass.appendChild(buttons);

    this.elBtnDone.addEventListener('click', () => this.close());
    this.elBtnReset.addEventListener('click', () => this._resetDefaults());
  }

  private _field(labelText: string): HTMLElement {
    const field = document.createElement('div');
    field.className = 'field';
    const label = document.createElement('div');
    label.className = 'field-label';
    label.textContent = labelText;
    field.appendChild(label);
    return field;
  }

  private _slider(min: number, max: number, step: number, value: number): HTMLInputElement {
    const input = document.createElement('input');
    input.type = 'range';
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    input.value = String(value);
    return input;
  }

  private _bindSlider(
    input: HTMLInputElement,
    key: 'sensitivity' | 'controlSize' | 'volumeMaster' | 'volumeMusic' | 'volumeSfx',
    format: (v: number) => string,
  ): void {
    const update = (): void => {
      const v = Number(input.value);
      this._set(key, v);
      const label = input.parentElement?.querySelector('.field-value');
      if (label) label.textContent = format(v);
    };
    input.addEventListener('input', update);
    input.addEventListener('change', update);
    update();
  }

  private _toggle(labelText: string, key: 'leftHanded' | 'reduceShake' | 'reduceFlashing' | 'haptics'): HTMLInputElement {
    const toggle = document.createElement('div');
    toggle.className = 'toggle';
    const label = document.createElement('span');
    label.className = 'toggle-label';
    label.textContent = labelText;
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = this.settings[key];
    const slider = document.createElement('div');
    slider.className = 'slider';
    const onChange = (): void => {
      this._set(key, input.checked);
    };
    input.addEventListener('change', onChange);
    toggle.appendChild(label);
    toggle.appendChild(input);
    toggle.appendChild(slider);
    this.elGlass.appendChild(toggle);
    return input;
  }

  private _set<K extends keyof Settings>(key: K, value: Settings[K]): void {
    this.settings = { ...this.settings, [key]: value };
    saveSettings(this.settings);
    if (this.onChange) this.onChange(this.settings);
  }

  private _resetDefaults(): void {
    this.settings = { ...DEFAULT_SETTINGS };
    this._syncControls();
    saveSettings(this.settings);
    if (this.onChange) this.onChange(this.settings);
  }

  private _syncControls(): void {
    this.elSens.value = String(this.settings.sensitivity);
    this.elSensValue.textContent = this.settings.sensitivity.toFixed(2);
    this.elSize.value = String(this.settings.controlSize);
    this.elSizeValue.textContent = this.settings.controlSize.toFixed(2);
    this.elMaster.value = String(this.settings.volumeMaster);
    this.elMasterValue.textContent = `${Math.round(this.settings.volumeMaster * 100)}%`;
    this.elMusic.value = String(this.settings.volumeMusic);
    this.elMusicValue.textContent = `${Math.round(this.settings.volumeMusic * 100)}%`;
    this.elSfx.value = String(this.settings.volumeSfx);
    this.elSfxValue.textContent = `${Math.round(this.settings.volumeSfx * 100)}%`;
    this.elLeftHanded.checked = this.settings.leftHanded;
    this.elShake.checked = this.settings.reduceShake;
    this.elFlashing.checked = this.settings.reduceFlashing;
    this.elHaptics.checked = this.settings.haptics;
    this.elQuality.value = this.settings.quality;
  }

  /** Show the settings overlay. */
  open(): void {
    this.container.classList.remove('hidden');
  }

  /** Hide the settings overlay. */
  close(): void {
    this.container.classList.add('hidden');
  }

  /** Remove the overlay from the DOM and release listeners. */
  dispose(): void {
    this.close();
    this.container.remove();
  }
}
