/** Online room + lobby overlay (src/app/Online.ts).
 *
 * Pure view layer: the App shell owns the NetSession and supplies handlers.
 * This file renders the create/join screen, the lobby roster with ready
 * checks, the share link, and the host's start button. Room codes are 6
 * chars from an unambiguous alphabet (no O/0/I/1/L).
 */

import {
  formatRoomCode,
  makeShareLink,
  parseShareLink,
  type LobbyView,
} from '../net';

const STYLE_ID = 'lf-online-style';
const NAME_KEY = 'lumenfall.name.v1';
/** No O/0/I/1/L — codes get read aloud and typed on phones. */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export interface OnlineHandlers {
  /** App creates the NetSession and joins/creates the room. */
  join: (code: string, name: string) => Promise<void>;
  leave: () => void;
  setReady: (ready: boolean) => void;
  startMatch: () => void;
}

export function randomRoomCode(): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < 6; i++) {
    out += CODE_ALPHABET[(bytes[i] ?? 0) % CODE_ALPHABET.length] ?? 'A';
  }
  return out;
}

/** Accepts a raw code ("ABC-DEF"), a lowercase code, or a full share link. */
export function extractCode(input: string): string {
  const trimmed = input.trim();
  const linked = parseShareLink(trimmed);
  if (linked) return linked.room;
  return trimmed.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
}

export function loadName(): string {
  try {
    return localStorage.getItem(NAME_KEY) ?? '';
  } catch {
    return '';
  }
}

export function saveName(name: string): void {
  try {
    localStorage.setItem(NAME_KEY, name);
  } catch {
    /* storage unavailable */
  }
}

function injectStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
.lf-online {
  position: absolute; inset: 0; z-index: 45;
  display: flex; flex-direction: column; align-items: center; justify-content: center;
  gap: 0.9rem; text-align: center; color: #e8f6ff;
  background: radial-gradient(ellipse at 50% 30%, rgba(20,30,60,0.6), rgba(2,3,5,0.94) 75%);
  font-family: 'Segoe UI', system-ui, sans-serif;
  padding: env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);
  user-select: none; -webkit-user-select: none; touch-action: manipulation;
}
.lf-online h2 {
  margin: 0; font-size: clamp(1.6rem, 8vw, 2.6rem); font-weight: 900; letter-spacing: 0.14em;
  background: linear-gradient(180deg, #aef6ff 10%, #00f5d4 60%, #7b2fff 100%);
  -webkit-background-clip: text; background-clip: text; color: transparent;
}
.lf-on-row { display: flex; gap: 0.5rem; align-items: center; justify-content: center; flex-wrap: wrap; }
.lf-on-input {
  pointer-events: auto; font: inherit; color: #c8fff4; letter-spacing: 0.2em;
  background: rgba(0,245,212,0.06); border: 1px solid rgba(0,245,212,0.4);
  border-radius: 0.6rem; padding: 0.55rem 0.8rem; text-transform: uppercase;
  width: 9.5rem; text-align: center; outline: none;
}
.lf-on-input:focus { border-color: #00f5d4; box-shadow: 0 0 14px rgba(0,245,212,0.3); }
.lf-on-input.name { letter-spacing: 0.05em; text-transform: none; width: 12rem; }
.lf-on-btn {
  pointer-events: auto; cursor: pointer; font: inherit; font-weight: 700;
  border: 1px solid rgba(0,245,212,0.5); color: #c8fff4; background: rgba(0,245,212,0.08);
  padding: 0.6rem 1.5rem; border-radius: 999px; letter-spacing: 0.1em; text-transform: uppercase;
  transition: transform .12s ease, background .12s;
}
.lf-on-btn:hover { background: rgba(0,245,212,0.16); transform: translateY(-1px); }
.lf-on-btn:active { transform: scale(0.97); }
.lf-on-btn.primary { border-color: #00f5d4; background: rgba(0,245,212,0.18); }
.lf-on-btn.ghost { border-color: rgba(255,255,255,0.18); color: #9fb7c9; background: transparent; }
.lf-on-btn:disabled { opacity: 0.4; cursor: default; transform: none; }
.lf-on-status { min-height: 1.2rem; font-size: 0.8rem; color: #ffe66d; letter-spacing: 0.06em; }
.lf-on-status.err { color: #ff4d8d; }
.lf-on-roster {
  pointer-events: none; display: flex; flex-direction: column; gap: 0.35rem;
  width: min(20rem, 86vw); margin: 0.2rem 0;
}
.lf-on-slot {
  display: flex; align-items: center; gap: 0.6rem; text-align: left;
  background: rgba(255,255,255,0.04); border: 1px solid rgba(255,255,255,0.08);
  border-radius: 0.6rem; padding: 0.4rem 0.7rem; font-size: 0.9rem;
}
.lf-on-slot .seat { opacity: 0.5; font-size: 0.7rem; width: 1.4rem; }
.lf-on-slot .nm { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lf-on-slot .host { color: #ffe66d; }
.lf-on-slot .rd { color: #00f5d4; font-weight: 700; }
.lf-on-slot .nr { color: #6b7f8f; }
.lf-on-code {
  font-size: 1.5rem; font-weight: 900; letter-spacing: 0.3em; color: #00f5d4;
  text-shadow: 0 0 18px rgba(0,245,212,0.45);
}
.lf-on-small { font-size: 0.72rem; opacity: 0.6; max-width: 20rem; line-height: 1.5; }
`;
  document.head.appendChild(style);
}

/** Room + lobby overlay. The App shell owns the NetSession; this class is
 *  pure view + callbacks. */
export class OnlineUI {
  private readonly root: HTMLElement;
  private readonly handlers: OnlineHandlers;
  private el: HTMLElement | null = null;
  private statusEl: HTMLElement | null = null;
  private rosterEl: HTMLElement | null = null;
  private startBtn: HTMLButtonElement | null = null;
  private readyBtn: HTMLButtonElement | null = null;
  private codeInput: HTMLInputElement | null = null;
  private nameInput: HTMLInputElement | null = null;
  private busy = false;
  /** Room code set by the shell once the session joins (LobbyView lacks it). */
  private roomCode = '';

  constructor(root: HTMLElement, handlers: OnlineHandlers) {
    this.root = root;
    this.handlers = handlers;
    injectStyles();
  }

  /** Show the create/join screen. `prefill` seeds the code field. */
  showRoom(prefill?: string): void {
    this.close();
    const el = document.createElement('div');
    el.className = 'lf-online';
    el.innerHTML = `
      <h2>ONLINE</h2>
      <div class="lf-on-row">
        <input class="lf-on-input name" id="lf-on-name" maxlength="12" placeholder="Name" />
      </div>
      <div class="lf-on-row">
        <input class="lf-on-input" id="lf-on-code" maxlength="24" placeholder="CODE or link" value="${prefill ? prefill.toUpperCase() : ''}" />
      </div>
      <div class="lf-on-row">
        <button class="lf-on-btn primary" data-act="create">Create room</button>
        <button class="lf-on-btn" data-act="join">Join</button>
      </div>
      <div class="lf-on-status" id="lf-on-status"></div>
      <div class="lf-on-row">
        <button class="lf-on-btn ghost" data-act="back">Back</button>
      </div>
      <div class="lf-on-small">Rooms are peer-to-peer (no server). Share the link
      or code with up to 7 friends. Empty seats are filled with bots.</div>
    `;
    this.el = el;
    this.statusEl = el.querySelector('#lf-on-status');
    this.codeInput = el.querySelector<HTMLInputElement>('#lf-on-code');
    this.nameInput = el.querySelector<HTMLInputElement>('#lf-on-name');
    if (this.nameInput) this.nameInput.value = loadName();
    el.addEventListener('click', (e) => {
      const act = (e.target as HTMLElement).dataset['act'];
      if (act === 'create') void this.submit(randomRoomCode());
      else if (act === 'join') {
        const code = extractCode(this.codeInput?.value ?? '');
        if (code.length < 4) {
          this.setStatus('Enter a room code or paste a share link.', true);
          return;
        }
        void this.submit(code);
      } else if (act === 'back') this.close();
    });
    el.addEventListener('keydown', (e) => {
      if ((e as KeyboardEvent).key === 'Enter') void this.submit(extractCode(this.codeInput?.value ?? ''));
    });
    this.root.appendChild(el);
  }

  /** Remember the room code for display + share link. */
  setRoomCode(code: string): void {
    this.roomCode = code;
  }

  /** Re-render the lobby roster from a fresh LobbyView. */
  showLobby(view: LobbyView): void {
    if (!this.el || !this.el.querySelector('#lf-on-roster')) {
      this.showLobbyShell(view);
    }
    this.refreshLobby(view);
  }

  /** Connection status line on whichever overlay is open. */
  setStatus(msg: string, err = false): void {
    if (!this.statusEl) return;
    this.statusEl.textContent = msg;
    this.statusEl.classList.toggle('err', err);
  }

  close(): void {
    this.el?.remove();
    this.el = null;
    this.statusEl = null;
    this.rosterEl = null;
    this.startBtn = null;
    this.readyBtn = null;
    this.codeInput = null;
    this.nameInput = null;
  }

  dispose(): void {
    this.close();
  }

  // ---------------------------------------------------------------------

  private async submit(code: string): Promise<void> {
    if (this.busy) return;
    const name = (this.nameInput?.value ?? '').trim() || 'Spark';
    saveName(name);
    this.busy = true;
    this.setStatus('Connecting to the room…');
    try {
      await this.handlers.join(code, name);
    } catch (e) {
      this.setStatus(`Failed: ${(e as Error).message ?? e}`, true);
    } finally {
      this.busy = false;
    }
  }

  private showLobbyShell(view: LobbyView): void {
    this.close();
    const el = document.createElement('div');
    el.className = 'lf-online';
    el.innerHTML = `
      <h2>LOBBY</h2>
      <div class="lf-on-code" id="lf-on-roomcode"></div>
      <div class="lf-on-row">
        <button class="lf-on-btn ghost" data-act="copy">Copy link</button>
        <button class="lf-on-btn ghost" data-act="leave">Leave</button>
      </div>
      <div class="lf-on-roster" id="lf-on-roster"></div>
      <div class="lf-on-row">
        <button class="lf-on-btn" data-act="ready">Ready</button>
        <button class="lf-on-btn primary" data-act="start" disabled>Start match</button>
      </div>
      <div class="lf-on-status" id="lf-on-status"></div>
      <div class="lf-on-small">Share the link so friends can join. Host starts when
      everyone is ready. Bots fill any seat left empty at start.</div>
    `;
    this.el = el;
    this.statusEl = el.querySelector('#lf-on-status');
    this.rosterEl = el.querySelector('#lf-on-roster');
    this.startBtn = el.querySelector<HTMLButtonElement>('[data-act="start"]');
    this.readyBtn = el.querySelector<HTMLButtonElement>('[data-act="ready"]');
    el.addEventListener('click', (e) => {
      const act = (e.target as HTMLElement).dataset['act'];
      if (act === 'ready' && this.readyBtn) {
        const next = this.readyBtn.dataset['on'] !== '1';
        this.readyBtn.dataset['on'] = next ? '1' : '0';
        this.readyBtn.textContent = next ? 'Not ready' : 'Ready';
        this.handlers.setReady(next);
      } else if (act === 'start') {
        this.handlers.startMatch();
      } else if (act === 'leave') {
        this.handlers.leave();
      } else if (act === 'copy') {
        void this.copyLink();
      }
    });
    this.root.appendChild(el);
    this.refreshLobby(view);
  }

  private refreshLobby(view: LobbyView): void {
    const codeEl = this.el?.querySelector('#lf-on-roomcode');
    if (codeEl) codeEl.textContent = formatRoomCode(this.roomCode);
    if (this.rosterEl) {
      this.rosterEl.innerHTML = view.players
        .map((p) => `
          <div class="lf-on-slot">
            <span class="seat">${p.seat + 1}</span>
            <span class="nm">${p.id === view.me ? 'You' : escapeHtml(p.name)}</span>
            ${p.host ? '<span class="host">★ host</span>' : ''}
            <span class="${p.ready || p.host ? 'rd' : 'nr'}">${p.ready || p.host ? '✓' : '…'}</span>
          </div>`)
        .join('');
    }
    const me = view.players.find((p) => p.id === view.me);
    const allReady = view.players.every((p) => p.ready || p.host);
    if (this.startBtn) this.startBtn.disabled = !(view.isHost && allReady && view.players.length > 0);
    if (this.readyBtn && me) {
      const on = me.ready || me.host;
      this.readyBtn.dataset['on'] = on ? '1' : '0';
      this.readyBtn.textContent = on ? 'Not ready' : 'Ready';
    }
  }

  private async copyLink(): Promise<void> {
    const link = makeShareLink(this.roomCode);
    try {
      await navigator.clipboard.writeText(link);
      this.setStatus('Link copied — send it to your friends.');
    } catch {
      this.setStatus(link);
    }
  }
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) =>
    c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '"' ? '&quot;' : '&#39;',
  );
}
