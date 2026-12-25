/** Title / pause screens. Results screen lives in src/ui/Results.ts. */

export interface TitleCallbacks {
  onQuick: (difficulty: 'easy' | 'medium' | 'hard') => void;
  onDaily: () => void;
  onSettings: () => void;
  onOnline: () => void;
  bestScore: number;
}

export interface PauseCallbacks {
  onResume: () => void;
  onQuit: () => void;
  onSettings: () => void;
}

const STYLE_ID = 'lf-screens-style';

function injectStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
.lf-screen {
  position: absolute; inset: 0; z-index: 40;
  display: flex; flex-direction: column; align-items: center; justify-content: center;
  gap: 1.1rem; text-align: center; color: #e8f6ff;
  background: radial-gradient(ellipse at 50% 30%, rgba(20,30,60,0.55), rgba(2,3,5,0.92) 75%);
  font-family: 'Segoe UI', system-ui, sans-serif;
  padding: env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);
  user-select: none; -webkit-user-select: none; touch-action: manipulation;
}
.lf-logo {
  font-size: clamp(3rem, 14vw, 5.2rem); font-weight: 900; letter-spacing: 0.08em;
  background: linear-gradient(180deg, #aef6ff 10%, #00f5d4 40%, #ff4d8d 75%, #7b2fff 100%);
  -webkit-background-clip: text; background-clip: text; color: transparent;
  filter: drop-shadow(0 0 22px rgba(0,245,212,0.35));
  line-height: 1;
}
.lf-tag { opacity: 0.75; font-size: 0.85rem; letter-spacing: 0.28em; text-transform: uppercase; margin-top: -0.4rem; }
.lf-btn {
  pointer-events: auto; cursor: pointer; border: 1px solid rgba(0,245,212,0.5);
  color: #c8fff4; background: rgba(0,245,212,0.08);
  padding: 0.7rem 2.2rem; border-radius: 999px; font-size: 1.05rem; font-weight: 700;
  letter-spacing: 0.12em; text-transform: uppercase; min-width: 13rem;
  transition: transform .12s ease, box-shadow .12s ease, background .12s;
  box-shadow: 0 0 18px rgba(0,245,212,0.15) inset, 0 0 12px rgba(0,245,212,0.12);
}
.lf-btn:hover { transform: translateY(-2px) scale(1.02); box-shadow: 0 0 28px rgba(0,245,212,0.4); background: rgba(0,245,212,0.16); }
.lf-btn:active { transform: scale(0.97); }
.lf-btn.primary { border-color: #00f5d4; background: rgba(0,245,212,0.18); }
.lf-btn.ghost { border-color: rgba(255,255,255,0.18); color: #9fb7c9; background: transparent; box-shadow: none; }
.lf-btn.disabled { opacity: 0.4; border-style: dashed; cursor: default; }
.lf-btn-row { display: flex; gap: 0.6rem; flex-wrap: wrap; justify-content: center; }
.lf-small { font-size: 0.75rem; opacity: 0.65; max-width: 30rem; line-height: 1.5; }
.lf-best { font-size: 0.9rem; color: #ffe66d; letter-spacing: 0.15em; text-transform: uppercase; }
.lf-hidden { display: none !important; }
`;
  document.head.appendChild(style);
}

/** Build the title screen element. */
export function buildTitle(cb: TitleCallbacks): HTMLElement {
  injectStyles();
  const root = document.createElement('div');
  root.className = 'lf-screen';
  root.innerHTML = `
    <div class="lf-logo">LUMENFALL</div>
    <div class="lf-tag">Light is life &middot; Light is score</div>
    <div class="lf-best">${cb.bestScore > 0 ? `Best score: ${Math.floor(cb.bestScore).toLocaleString()}` : 'The dark is waiting'}</div>
    <div class="lf-btn-row">
      <button class="lf-btn ghost" data-act="hint">How to play</button>
      <button class="lf-btn ghost" data-act="settings">Settings</button>
    </div>
    <div class="lf-btn-row">
      <button class="lf-btn" data-diff="easy">Easy</button>
      <button class="lf-btn primary" data-diff="medium">Medium</button>
      <button class="lf-btn" data-diff="hard">Hard</button>
    </div>
    <button class="lf-btn" data-act="daily">Daily challenge</button>
    <button class="lf-btn" data-act="online">Online</button>
    <div class="lf-small" id="lf-help" hidden>
      WASD / arrows to move &middot; Space to dash (costs 10 light) &middot; Q wall kick &middot;
      Shift fast-fall &middot; E use power-up.<br/>
      Touch: drag the left half to steer, swipe right half to dash,
      tap to use a power-up, hold to fast-fall.<br/>
      Dash into rivals to steal their light — dash into a dash to reflect it.
    </div>
  `;
  root.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    const diff = t.dataset['diff'] as 'easy' | 'medium' | 'hard' | undefined;
    if (diff) {
      cb.onQuick(diff);
      return;
    }
    switch (t.dataset['act']) {
      case 'daily':
        cb.onDaily();
        break;
      case 'settings':
        cb.onSettings();
        break;
      case 'online':
        cb.onOnline();
        break;
      case 'hint': {
        const help = root.querySelector<HTMLElement>('#lf-help');
        if (help) help.hidden = !help.hidden;
        break;
      }
      default:
        break;
    }
  });
  return root;
}

/** Build the pause overlay. */
export function buildPause(cb: PauseCallbacks): HTMLElement {
  injectStyles();
  const root = document.createElement('div');
  root.className = 'lf-screen';
  root.style.background = 'rgba(2,3,5,0.78)';
  root.innerHTML = `
    <div class="lf-logo" style="font-size:2.4rem">PAUSED</div>
    <button class="lf-btn primary" data-act="resume">Resume</button>
    <button class="lf-btn ghost" data-act="settings">Settings</button>
    <button class="lf-btn ghost" data-act="quit">Quit to title</button>
  `;
  root.addEventListener('click', (e) => {
    const act = (e.target as HTMLElement).dataset['act'];
    if (act === 'resume') cb.onResume();
    else if (act === 'settings') cb.onSettings();
    else if (act === 'quit') cb.onQuit();
  });
  return root;
}
