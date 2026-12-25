import { COLORS } from '../config';
import { type WorldSnapshot } from '../types';

/** Z-index for the results overlay, above the HUD and Pixi canvas. */
const RESULTS_Z = 60;

/** DOM id prefix used by every element this module creates. */
const PFX = 'lf-results';

function colorHex(value: number): string {
  return '#' + (value >>> 0).toString(16).padStart(6, '0');
}

function seatColor(seat: number): string {
  const sparks = COLORS.sparks;
  const idx = Math.max(0, Math.min(seat, sparks.length - 1));
  return colorHex(sparks[idx] ?? 0xffffff);
}

interface Placement {
  id: string;
  name: string;
  score: number;
  seat: number;
  rank: number;
}

interface DerivedAwards {
  /** Player id with the highest current light (proxy for "light banked"). */
  mostLight: string | null;
  /** Player id with the highest current combo (proxy for "longest combo"). */
  longestCombo: string | null;
  /** Player id that scored the match's first kill (from `firstBlood` flag). */
  firstBlood: string | null;
}

/** Injected, self-contained styles (scoped to the PFX prefix). */
const STYLES = `
#${PFX} {
  position: fixed;
  inset: 0;
  z-index: ${RESULTS_Z};
  display: flex;
  align-items: center;
  justify-content: center;
  flex-direction: column;
  color: #e8eaf2;
  font-family: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
  background: rgba(5, 6, 10, 0.82);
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
  background: rgba(15, 20, 30, 0.7);
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 16px;
  padding: 24px 28px;
  box-shadow: 0 20px 50px rgba(0, 0, 0, 0.5);
  width: min(360px, 92vw);
  max-height: 92vh;
  overflow-y: auto;
}
#${PFX} .title {
  font-size: 26px;
  font-weight: 900;
  letter-spacing: 0.06em;
  text-align: center;
  margin: 0 0 4px 0;
  color: #ffe66d;
  text-shadow: 0 0 20px rgba(255, 230, 109, 0.35);
}
#${PFX} .subtitle {
  font-size: 13px;
  text-align: center;
  color: #8a93a8;
  margin: 0 0 20px 0;
}
#${PFX} .placements { margin-bottom: 18px; }
#${PFX} .placements-title {
  font-size: 11px;
  text-transform: uppercase;
  letter-spacing: 0.16em;
  color: #8a93a8;
  margin: 0 0 10px 0;
}
#${PFX} .placement-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 7px 10px;
  border-radius: 10px;
  margin-bottom: 6px;
  font-size: 14px;
  font-weight: 700;
  border: 1px solid transparent;
}
#${PFX} .placement-row:hover { background: rgba(255, 255, 255, 0.04); }
#${PFX} .placement-row.first { background: rgba(255, 230, 109, 0.1); border-color: rgba(255, 230, 109, 0.35); }
#${PFX} .placement-row.second { background: rgba(190, 200, 210, 0.08); border-color: rgba(190, 200, 210, 0.3); }
#${PFX} .placement-row.third { background: rgba(210, 140, 60, 0.1); border-color: rgba(210, 140, 60, 0.35); }
#${PFX} .place-badge {
  width: 26px;
  height: 26px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  font-size: 13px;
  font-weight: 900;
  color: #05060a;
}
#${PFX} .placement-row.first .place-badge { background: #ffe66d; }
#${PFX} .placement-row.second .place-badge { background: #bdc8d2; }
#${PFX} .placement-row.third .place-badge { background: #d28c3c; }
#${PFX} .placement-row:not(.first):not(.second):not(.third) .place-badge { background: rgba(255,255,255,0.12); color: #cbd5e1; }
#${PFX} .placement-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex-shrink: 0;
  box-shadow: 0 0 8px currentColor;
}
#${PFX} .placement-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; opacity: 0.95; }
#${PFX} .placement-score { font-variant-numeric: tabular-nums; color: #8a93a8; }

/* awards */
#${PFX} .awards { margin-bottom: 22px; }
#${PFX} .awards-title {
  font-size: 11px;
  text-transform: uppercase;
  letter-spacing: 0.16em;
  color: #8a93a8;
  margin: 0 0 8px 0;
  text-align: center;
}
#${PFX} .award-chips { display: flex; gap: 8px; justify-content: center; flex-wrap: wrap; }
#${PFX} .award-chip {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 10px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.18);
  background: rgba(255, 255, 255, 0.05);
  font-size: 11px;
  font-weight: 800;
  color: #cbd5e1;
}
#${PFX} .award-chip.empty { color: #5a6478; border-style: dashed; border-color: rgba(255,255,255,0.1); }
#${PFX} .award-icon { font-size: 13px; }

/* buttons */
#${PFX} .buttons { display: flex; gap: 10px; justify-content: center; }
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
#${PFX} .btn-rematch {
  background: #ffe66d;
  color: #05060a;
  flex: 1;
}
#${PFX} .btn-quit {
  background: transparent;
  border: 1px solid rgba(255, 255, 255, 0.35);
  color: #e8eaf2;
  flex: 1;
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
 * End-of-match results screen.
 *
 * Full-screen modal (`pointer-events: auto`): it intentionally blocks game
 * touches because the match is over. Buttons are `pointer-events: auto` by
 * virtue of being inside the modal container.
 *
 * Awards are derived from what `WorldSnapshot` offers:
 *   - 'Most Light Banked'   -> player with highest `light` (snapshot only
 *     carries current light, not a banked total; using current as proxy).
 *   - 'Longest Combo'       -> player with highest `combo` (snapshot only
 *     carries current combo, not a peak; using current as proxy).
 *   - 'First Blood'         -> player whose snapshot entry has `firstBlood ===
 *     true`; shown as empty when no player claimed it.
 */
export class Results {
  private readonly container: HTMLElement;
  private readonly elGlass: HTMLElement;
  private readonly elPlacements: HTMLElement;
  private readonly elAwards: HTMLElement;
  private readonly elBtnRematch: HTMLButtonElement;
  private readonly elBtnQuit: HTMLButtonElement;

  constructor(root: HTMLElement) {
    ensureStyles(root);

    this.container = document.createElement('div');
    this.container.id = PFX;
    this.container.classList.add('hidden');
    root.appendChild(this.container);

    this.elGlass = document.createElement('div');
    this.elGlass.className = 'glass';
    this.container.appendChild(this.elGlass);

    const title = document.createElement('h1');
    title.className = 'title';
    title.textContent = 'MATCH OVER';
    this.elGlass.appendChild(title);

    const subtitle = document.createElement('p');
    subtitle.className = 'subtitle';
    subtitle.textContent = 'Match complete';
    this.elGlass.appendChild(subtitle);

    // placements
    const placements = document.createElement('div');
    placements.className = 'placements';
    const placementsTitle = document.createElement('h2');
    placementsTitle.className = 'placements-title';
    placementsTitle.textContent = 'PLACEMENTS';
    placements.appendChild(placementsTitle);
    this.elPlacements = document.createElement('div');
    placements.appendChild(this.elPlacements);
    this.elGlass.appendChild(placements);

    // awards
    const awards = document.createElement('div');
    awards.className = 'awards';
    const awardsTitle = document.createElement('h2');
    awardsTitle.className = 'awards-title';
    awardsTitle.textContent = 'AWARDS';
    awards.appendChild(awardsTitle);
    this.elAwards = document.createElement('div');
    this.elAwards.className = 'award-chips';
    awards.appendChild(this.elAwards);
    this.elGlass.appendChild(awards);

    // buttons
    const buttons = document.createElement('div');
    buttons.className = 'buttons';
    this.elBtnRematch = document.createElement('button');
    this.elBtnRematch.className = 'btn-rematch';
    this.elBtnRematch.type = 'button';
    this.elBtnRematch.textContent = 'Rematch';
    this.elBtnQuit = document.createElement('button');
    this.elBtnQuit.className = 'btn-quit';
    this.elBtnQuit.type = 'button';
    this.elBtnQuit.textContent = 'Quit';
    buttons.appendChild(this.elBtnRematch);
    buttons.appendChild(this.elBtnQuit);
    this.elGlass.appendChild(buttons);
  }

  /** Show the results screen for a finished snapshot. */
  show(
    snapshot: WorldSnapshot,
    names: Map<string, string>,
    callbacks: { onRematch: () => void; onQuit: () => void },
  ): void {
    const placements = this._computePlacements(snapshot, names);
    this._renderPlacements(placements);
    const awards = this._deriveAwards(snapshot);
    this._renderAwards(awards, names);

    this.elBtnRematch.onclick = () => {
      callbacks.onRematch();
    };
    this.elBtnQuit.onclick = () => {
      callbacks.onQuit();
    };

    this.container.classList.remove('hidden');
  }

  /** Hide the results screen. */
  hide(): void {
    this.container.classList.add('hidden');
    this.elBtnRematch.onclick = null;
    this.elBtnQuit.onclick = null;
  }

  dispose(): void {
    this.hide();
    this.container.remove();
  }

  private _computePlacements(snapshot: WorldSnapshot, names: Map<string, string>): Placement[] {
    return [...snapshot.players]
      .sort((a, b) => b.score - a.score || a.light - b.light)
      .map((p, i) => ({
        id: p.id,
        name: names.get(p.id) ?? `Player ${p.id.slice(-4)}`,
        score: p.score,
        seat: p.seat,
        rank: i + 1,
      }));
  }

  private _renderPlacements(placements: Placement[]): void {
    this.elPlacements.textContent = '';
    const maxShow = Math.min(placements.length, 8);
    for (let i = 0; i < maxShow; i++) {
      const p = placements[i];
      if (!p) continue;
      const row = document.createElement('div');
      row.className = `placement-row${i === 0 ? ' first' : i === 1 ? ' second' : i === 2 ? ' third' : ''}`;

      const badge = document.createElement('span');
      badge.className = 'place-badge';
      badge.textContent = String(p.rank);
      row.appendChild(badge);

      const dot = document.createElement('span');
      dot.className = 'placement-dot';
      dot.style.backgroundColor = seatColor(p.seat);
      row.appendChild(dot);

      const name = document.createElement('span');
      name.className = 'placement-name';
      name.textContent = p.name;
      row.appendChild(name);

      const score = document.createElement('span');
      score.className = 'placement-score';
      score.textContent = String(p.score);
      row.appendChild(score);

      this.elPlacements.appendChild(row);
    }
  }

  private _deriveAwards(snapshot: WorldSnapshot): DerivedAwards {
    const mostLight = this._bestBy(snapshot.players, (p) => p.light);
    const longestCombo = this._bestBy(snapshot.players, (p) => p.combo);
    const firstBloodPlayer = snapshot.players.find((p) => p.firstBlood === true);
    const firstBlood = firstBloodPlayer ? firstBloodPlayer.id : null;
    return { mostLight, longestCombo, firstBlood };
  }

  private _bestBy(players: WorldSnapshot['players'], pick: (p: typeof players[number]) => number): string | null {
    let best: string | null = null;
    let bestValue = -Infinity;
    for (const p of players) {
      const v = pick(p);
      if (v > bestValue) {
        bestValue = v;
        best = p.id;
      }
    }
    return players.length > 0 ? best : null;
  }

  private _renderAwards(awards: DerivedAwards, names: Map<string, string>): void {
    this.elAwards.textContent = '';
    const chips: Array<{
      label: string;
      value: string | null;
      empty: boolean;
      /** Resolved display name, used instead of the raw id suffix when set. */
      name?: string;
    }> = [
      { label: 'Most Light Banked', value: awards.mostLight, empty: awards.mostLight === null },
      { label: 'Longest Combo', value: awards.longestCombo, empty: awards.longestCombo === null },
      {
        label: 'First Blood',
        value: awards.firstBlood,
        empty: awards.firstBlood === null,
        name: awards.firstBlood ? this._playerName(awards.firstBlood, names) : undefined,
      },
    ];
    for (const chip of chips) {
      const el = document.createElement('div');
      el.className = `award-chip${chip.empty ? ' empty' : ''}`;
      const icon = document.createElement('span');
      icon.className = 'award-icon';
      icon.textContent = chip.empty ? '—' : '★';
      el.appendChild(icon);
      const label = document.createElement('span');
      label.textContent = chip.label;
      el.appendChild(label);
      if (!chip.empty && chip.value) {
        const name = document.createElement('span');
        name.textContent = `— ${chip.name ?? chip.value.slice(-4)}`;
        name.style.color = '#8a93a8';
        name.style.fontWeight = '600';
        el.appendChild(name);
      }
      this.elAwards.appendChild(el);
    }
  }

  private _playerName(id: string, names: Map<string, string>): string {
    return names.get(id) ?? `Player ${id.slice(-4)}`;
  }
}
