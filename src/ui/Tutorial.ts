/** Z-index for the tutorial overlay, above the HUD; below results (60). */
const TUTORIAL_Z = 70;

/** DOM id prefix used by every element this module creates. */
const PFX = 'lf-tutorial';

/** localStorage key that records tutorial completion. */
const TUTORIAL_DONE_KEY = 'lumenfall.tutorial.v1';

/** A single tutorial step. */
interface TutorialStep {
  /** Action the shell must report via `handleAction` to clear this step. */
  action: 'move' | 'dash' | 'kick' | 'powerup';
  /** Short heading shown above the instruction. */
  heading: string;
  /** Instruction text. */
  text: string;
}

const STEPS: readonly TutorialStep[] = [
  {
    action: 'move',
    heading: 'Steer',
    text: 'Drag the left joystick (or hold WASD) to move. Keep going until the dot fills.',
  },
  {
    action: 'dash',
    heading: 'Dash',
    text: 'Swipe across the right side (or press Space) to dash forward. Dash into rivals to steal light.',
  },
  {
    action: 'kick',
    heading: 'Wall kick',
    text: 'Drive into a wall, then kick off it (Q on keyboard) to rebound and keep your momentum.',
  },
  {
    action: 'powerup',
    heading: 'Power-up',
    text: 'Tap the right side (or press E) to use your held power-up. Pick one up from the field first.',
  },
] as const;

/** Injected, self-contained styles (scoped to the PFX prefix). */
const STYLES = `
#${PFX} {
  position: fixed;
  inset: 0;
  z-index: ${TUTORIAL_Z};
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  color: #e8eaf2;
  font-family: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
  background: radial-gradient(ellipse at 50% 30%, rgba(20, 30, 60, 0.55), rgba(2, 3, 5, 0.95) 75%);
  padding:
    env(safe-area-inset-top)
    env(safe-area-inset-right)
    env(safe-area-inset-bottom)
    env(safe-area-inset-left);
  box-sizing: border-box;
  /* Intentionally pointer-events: none so game touches pass through.
     Only buttons opt back in via .lf-interactive. */
  pointer-events: none;
}
#${PFX}.hidden { display: none !important; }
#${PFX} * { user-select: none; -webkit-user-select: none; box-sizing: border-box; pointer-events: none; }
#${PFX} .lf-interactive { pointer-events: auto; }
#${PFX} .glass {
  background: rgba(15, 20, 30, 0.75);
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 16px;
  padding: 22px 26px;
  box-shadow: 0 20px 50px rgba(0, 0, 0, 0.5);
  width: min(340px, 92vw);
  text-align: center;
  pointer-events: auto;
}
#${PFX} .title {
  font-size: 19px;
  font-weight: 900;
  letter-spacing: 0.08em;
  text-align: center;
  margin: 0 0 6px 0 0 0;
  color: #ffe66d;
  text-shadow: 0 0 20px rgba(255, 230, 109, 0.35);
}
#${PFX} .subtitle {
  font-size: 13px;
  color: #8a93a8;
  margin: 0 0 18px 0;
  line-height: 1.5;
}

/* progress dots */
#${PFX} .dots {
  display: flex;
  gap: 8px;
  justify-content: center;
  margin: 0 0 16px 0;
}
#${PFX} .dot {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.12);
  border: 1px solid rgba(255, 255, 255, 0.25);
}
#${PFX} .dot.active {
  background: #00f5d4;
  border-color: #00f5d4;
  box-shadow: 0 0 14px rgba(0, 245, 212, 0.5);
}

/* current step instruction */
#${PFX} .step {
  margin: 0 0 10px 0;
}
#${PFX} .step-heading {
  font-size: 11px;
  font-weight: 800;
  letter-spacing: 0.2em;
  text-transform: uppercase;
  color: #8a93a8;
  margin: 0 0 4px 0;
}
#${PFX} .step-text {
  font-size: 15px;
  color: #e8eaf2;
  margin: 0;
  line-height: 1.5;
}

/* skip + action hint */
#${PFX} .skip {
  margin-top: 18px;
  text-align: center;
}
#${PFX} .skip-text {
  font-size: 11px;
  color: #5a6478;
  margin: 0 0 8px 0;
}
#${PFX} button {
  pointer-events: auto;
  appearance: none;
  border: 1px solid rgba(0, 245, 212, 0.5);
  border-radius: 10px;
  padding: 9px 18px;
  font-size: 13px;
  font-weight: 800;
  text-transform: uppercase;
  letter-spacing: 0.14em;
  color: #c8fff4;
  background: rgba(0, 245, 212, 0.08);
  cursor: pointer;
  transition: transform 0.05s ease, box-shadow 0.12s ease, background 0.12s;
}
#${PFX} button:active { transform: scale(0.96); }
#${PFX} button.primary {
  border-color: #00f5d4;
  background: rgba(0, 245, 212, 0.16);
  box-shadow: 0 0 20px rgba(0, 245, 212, 0.25);
}

/* completion state */
#${PFX} .complete {
  font-size: 13px;
  color: #00f5d4;
  margin-top: 10px;
  display: none;
}
#${PFX}.done .complete { display: block; }
#${PFX}.done .skip { display: none; }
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
 * 30-second interactive tutorial overlay.
 *
 * Four action-gated steps: move (magnitude > 0.5), dash, wall kick, power-up.
 * The shell reports player actions via `handleAction`; it must only report
 * 'move' once the joystick/WASD magnitude exceeds 0.5.
 *
 * The overlay uses `pointer-events: none` so it never steals game touches;
 * only the skip button opts back in with `pointer-events: auto`. Completion
 * is persisted to localStorage (`lumenfall.tutorial.v1 = '1'`) and reported
 * exactly once via `onComplete`.
 */
export class Tutorial {
  private readonly container: HTMLElement;
  private readonly elGlass: HTMLElement;
  private readonly elHeading: HTMLElement;
  private readonly elText: HTMLElement;
  private readonly elDots: HTMLElement;
  private readonly elSkipText: HTMLElement;
  private readonly elSkipBtn: HTMLButtonElement;
  private readonly elComplete: HTMLElement;

  private readonly opts: { onComplete: () => void; onSkip: () => void };
  private stepIndex = 0;
  private completed = false;
  private onCompleteFired = false;

  constructor(root: HTMLElement, opts: { onComplete: () => void; onSkip: () => void }) {
    ensureStyles(root);

    this.opts = opts;

    this.container = document.createElement('div');
    this.container.id = PFX;
    this.container.classList.add('hidden');
    root.appendChild(this.container);

    this.elGlass = document.createElement('div');
    this.elGlass.className = 'glass';
    this.container.appendChild(this.elGlass);

    const title = document.createElement('h2');
    title.className = 'title';
    title.textContent = 'TUTORIAL';
    this.elGlass.appendChild(title);

    const subtitle = document.createElement('p');
    subtitle.className = 'subtitle';
    subtitle.textContent = 'Learn the basics in under 30 seconds.';
    this.elGlass.appendChild(subtitle);

    // progress dots
    this.elDots = document.createElement('div');
    this.elDots.className = 'dots';
    for (let i = 0; i < STEPS.length; i++) {
      const dot = document.createElement('div');
      dot.className = 'dot';
      dot.id = `${PFX}-dot-${i}`;
      this.elDots.appendChild(dot);
    }
    this.elGlass.appendChild(this.elDots);

    // current step instruction
    this.elHeading = document.createElement('h3');
    this.elHeading.className = 'step-heading';
    this.elGlass.appendChild(this.elHeading);
    this.elText = document.createElement('p');
    this.elText.className = 'step-text';
    this.elGlass.appendChild(this.elText);

    // skip
    const skipWrap = document.createElement('div');
    skipWrap.className = 'skip';
    this.elSkipText = document.createElement('p');
    this.elSkipText.className = 'skip-text';
    this.elSkipText.textContent = 'Not now?';
    skipWrap.appendChild(this.elSkipText);
    this.elSkipBtn = document.createElement('button');
    this.elSkipBtn.type = 'button';
    this.elSkipBtn.className = 'lf-interactive';
    this.elSkipBtn.textContent = 'Skip';
    this.elSkipBtn.addEventListener('click', () => {
      this.opts.onSkip();
    });
    skipWrap.appendChild(this.elSkipBtn);
    this.elGlass.appendChild(skipWrap);

    // completion
    this.elComplete = document.createElement('p');
    this.elComplete.className = 'complete';
    this.elComplete.textContent = 'Tutorial complete — you are ready.';
    this.elGlass.appendChild(this.elComplete);

    this._render();
  }

  /** Show the tutorial overlay. */
  show(): void {
    this.container.classList.remove('hidden');
  }

  /**
   * Report a player action. Advances the current step when the action matches
   * the step's gate. Completion fires `onComplete` exactly once and persists
   * `lumenfall.tutorial.v1 = '1'`.
   */
  handleAction(a: 'move' | 'dash' | 'kick' | 'powerup'): void {
    if (this.completed) return;
    const step = STEPS[this.stepIndex];
    if (!step) return;
    if (a !== step.action) return;

    this.stepIndex += 1;
    if (this.stepIndex >= STEPS.length) {
      this._complete();
    } else {
      this._render();
    }
  }

  /** Hide and remove the overlay from the DOM. */
  dispose(): void {
    this.container.classList.add('hidden');
    this.container.remove();
  }

  private _render(): void {
    const step = STEPS[this.stepIndex];
    if (!step) return;
    this.elHeading.textContent = step.heading;
    this.elText.textContent = step.text;
    this.container.classList.remove('done');
    this.elComplete.style.display = 'none';
    this.elSkipText.style.display = '';
    this.elSkipBtn.style.display = '';
    for (let i = 0; i < STEPS.length; i++) {
      const dot = document.getElementById(`${PFX}-dot-${i}`);
      if (dot) dot.classList.toggle('active', i < this.stepIndex);
    }
  }

  private _complete(): void {
    this.completed = true;
    this.container.classList.add('done');
    this.elSkipText.style.display = 'none';
    this.elSkipBtn.style.display = 'none';
    this.elComplete.style.display = '';
    for (let i = 0; i < STEPS.length; i++) {
      const dot = document.getElementById(`${PFX}-dot-${i}`);
      if (dot) dot.classList.add('active');
    }
    try {
      localStorage.setItem(TUTORIAL_DONE_KEY, '1');
    } catch {
      // storage may be unavailable (private mode); ignore
    }
    if (!this.onCompleteFired) {
      this.onCompleteFired = true;
      this.opts.onComplete();
    }
  }
}
