# Lumenfall

**Light is life. Light is score.** A fast-paced competitive arena game for the
browser: you are a spark in a narrow shaft while a curtain of darkness sinks
from above. Burn light to dash, steal it from rivals, grind the walls to keep
your flame alive — and don't get caught in the dark. Matches last 3 minutes;
highest score wins.

![Lumenfall in play](lumenfall-game.png)

**Play:** https://einkaktus64.github.io/lumenfall/

- TypeScript (strict) · Vite · PixiJS 8 (WebGPU, WebGL fallback) · Bun
- Zero asset files — all visuals and audio are generated in code
- Fixed 60 Hz simulation, decoupled rendering
- Full design document: [docs/DESIGN.md](docs/DESIGN.md)

## The light economy

Your **light** (0–100, starts at 50) is health, fuel and score multiplier at
the same time. More light = bigger, faster, brighter — and a bigger multiplier.
It drains 1 point every second, always. All values live in `src/config.ts`.

| Action | Light effect |
|---|---|
| Passive drain | −1 /s |
| Dash | −10 (blocked below 10) |
| Dash hit on a rival | +10 refund, steal up to 20 from them |
| Counter (dash into a rival dash, ≤120 ms apart) | reflect both, no light moves |
| Edge grind (hug a shaft wall) | +4 /s |
| Wall-kick chain (kick off a wall) | +2 per kick |
| Standing in a laser | −8 /s |
| Shadow sabotage (as a shadow, near a rival) | −6 /s from them |
| Shadow revive | +15 (steal your way back) |

At **0 light** — or when the darkness catches you — you become a **shadow**:
you can still drift around, drain nearby rivals and slowly rebuild yourself,
then revive by hitting the steal threshold. Getting dash-hit to 0 light also
turns you into a shadow.

Chained actions (dash, wall-kick, counter, dash hit, platform bounce,
power-up use) within 3 s build a **combo up to ×5**, which multiplies your
score rate. See the [scoring formula](docs/DESIGN.md#9-match-structure--scoring)
in the design doc.

## Controls

### Keyboard

| Key | Action |
|---|---|
| `WASD` / arrows | Move |
| `Space` | Dash — in your current movement direction (down if idle) |
| `Shift` (hold) | Fast-fall |
| `Q` | Wall kick (must be near a wall) |
| `E` | Use held power-up |

### Touch (portrait, two-thumb)

| Gesture | Action |
|---|---|
| Left half — press & drag | Floating joystick (spawns where your thumb lands) |
| Right half — swipe (≥40 px) | Dash in the swipe direction |
| Right half — tap | Use held power-up |
| Right half — hold (≥0.25 s) | Fast-fall |

Left-handed mode (setting) swaps the two halves.

### Gamepad

| Input | Action |
|---|---|
| Left stick | Move (0.25 deadzone) |
| `A` / Cross | Dash |
| `B` / Circle, `LB`, `RT` | Fast-fall (hold) |
| `X` / Square | Wall kick |
| `Y` / Triangle | Use power-up |

**Dash aim assist:** if a rival is within 260 px and roughly ahead of your dash
(≤60°), your dash direction bends toward them. Strength scales with the
sensitivity setting.

The game auto-pauses when the tab loses focus (pause overlay: resume / quit).
A dedicated pause key isn't bound yet.

## How a match works

- **3:00** matches, 5 shaft phases of 30 s each, then a 30 s **Blackout**
  finale where the darkness doubles its descent speed.
- Phase order: **lasers → mirrors → gravity flips → crumbling platforms →
  wind**, with a 3 s warning before every change.
- Score accrues every second: `multiplier × 8 pts/s`, where the multiplier
  combines your light level (×0.5–1.5) and combo (×1–3).
- When time expires, the results screen shows placements and awards.

## Modes

| Mode | Status | What it is |
|---|---|---|
| **Quick play** | ✅ | You + 3 bots on easy / medium / hard. Bots chase light, grind edges, dodge the darkness and dash-steal you. |
| **Daily challenge** | ✅ | One date-seeded shaft per day (same for everyone), medium bots. Your best score is kept locally and shown on the title screen (the best is shared across modes). |
| **Online rooms** | 🚧 In development | Planned: serverless P2P rooms over [Trystero](https://github.com/dmotz/trystero) (Nostr rendezvous, no backend), host-authoritative sync, up to 8 sparks, bots replacing disconnects. The title-screen button is disabled for now; `src/net/` is being built. See [docs/DESIGN.md](docs/DESIGN.md#11-online-model-intended). |

## Power-ups

Pickups spawn every 8 s (max 3 on the field). You hold **one** at a time and
activate it with `E` / tap / `Y`; each activation lasts 6 s.

| Power-up | Intended effect |
|---|---|
| ⚡ Chain Lightning | Zaps the nearest rivals (3 jumps) |
| 🕳 Black Hole | Pull zone that drags rivals in (120 px) |
| 🎭 Decoy | Spawns a fake spark |
| ⏳ Time Shard | Slows other sparks to 50% |
| 🪞 Mirror Shield | Reflects one incoming dash (4 s window) |

> Pickup → hold → activate flow, HUD slot and audio/visual feedback are
> implemented; the individual *effects* are still being wired into the
> simulation (task T6 in `.opencode/TASKS.md`).

## Settings

Options are loaded at boot and persisted in `localStorage`
(`lumenfall.settings.v1`); the in-game settings screen is being integrated.

| Setting | Default | What it does |
|---|---|---|
| Sensitivity | 1 | Touch joystick + aim-assist strength |
| Control size | 1 | On-screen joystick radius multiplier |
| Left-handed | off | Joystick on the right half |
| Reduce shake | off | Screen shake at 25% intensity |
| Reduce flashing | off | Phase-change flash dimmed (0.45 → 0.15 alpha) |
| Master / Music / SFX volume | 0.9 / 0.6 / 0.8 | Audio buses |
| Haptics | on | Touch vibration where supported |
| Quality | auto | `auto` / `low` / `medium` / `high` render tier |

## Performance & accessibility

- **Auto quality scaling** (`src/render/Renderer.ts`): three tiers adjust
  particle budgets (40/80/120), trail length and glow layers. Degrades when
  FPS drops below 45, climbs back when above 60; device pixel ratio capped
  at 2.
- **Reduce shake / reduce flashing** options for photosensitivity and motion
  comfort (see table above).
- Touch-first layout with `env(safe-area-inset-*)` padding; no scroll/zoom
  gestures leak into the page.
- Fixed-timestep sim means rendering hitches never change match outcomes.

## Development

Uses [Bun](https://bun.sh):

```bash
bun install        # install dependencies
bun run dev        # dev server → http://localhost:5173/lumenfall/
bun run check      # typecheck (tsc --noEmit) + production build
bun run preview    # serve the built bundle
```

### Layout

| Path | Responsibility |
|---|---|
| `src/config.ts` | Every tuning value, `Settings`, neon palette — single source of truth |
| `src/types.ts` | Snapshots, network message contracts, phase/power-up enums |
| `src/game/` | `World` (tick, hazards, combat, scoring), `Player` (state + physics), `Bot` (AI) |
| `src/render/` | PixiJS 8 scene, particles, shake/hit-stop/slow-mo, quality tiers |
| `src/input/` | Keyboard/gamepad/touch → one `InputState`, dash aim assist |
| `src/audio/` | WebAudio-synthesized SFX + adaptive music (no files) |
| `src/ui/` | HUD, results, settings & tutorial screens (DOM overlays) |
| `src/app/` | App shell: game loop, title/pause screens, match lifecycle |
| `src/util/` | Seeded RNG (mulberry32, daily seed, room codes), math, object pool |
| `src/net/` | Trystero P2P rooms — **in development** |
| `.opencode/` | Project subagents (`sim`, `render`, `ui`, `audio`, `net`, `qa`) + task catalog `TASKS.md` |

The game is built by parallel OpenCode subagents with strict ownership zones
(see `.opencode/README.md`); `bun run check` is the acceptance bar for every
task.

## Deploy

Pushing to `main` runs `.github/workflows/deploy.yml`: Bun install →
`bun run check` → upload `dist/` → GitHub Pages. Vite `base` is `/lumenfall/`
(`vite.config.ts`), so both dev and production URLs live under that
sub-path.