# Lumenfall

A fast-paced competitive browser game. **2–8 sparks** race down a collapsing
shaft while **darkness** chases from above. Matches last 3 minutes; highest
score wins. Built with TypeScript (strict), Vite, PixiJS 8 (WebGPU with
WebGL fallback) and Trystero for serverless peer-to-peer multiplayer — no
backend, all assets generated in code.

**Play:** https://einkaktus64.github.io/lumenfall/

## The light economy

Your **light** (0–100) is health, boost fuel, and score multiplier all at
once. It starts at 50 and drains over time:

- **Dash** costs 10 light. Hitting a rival with a dash **refunds the cost
  and steals 20** of theirs.
- Dash into an incoming rival dash within **120 ms** to **counter** (reflect) it.
- **Near-misses**, **edge grinding** (hugging shaft walls) and **wall-kick
  chains** grant light.
- Chained actions within 3 s build a **combo up to ×5**, amplifying score.
- More light = brighter, faster, bigger — and a higher score multiplier.
- At 0 light (or when darkness catches you) you become a **shadow**: you can
  still sabotage rivals and revive by stealing their light.

## Controls

### Keyboard

| Key | Action |
|---|---|
| `A`/`D` or `←`/`→` | Move left / right |
| `W`/`S` or `↑`/`↓` | Move up / down |
| `Space` | Dash (in your movement direction) |
| `Shift` (hold) | Fast-fall |
| `Q` | Wall kick (near a wall) |
| `E` | Use power-up |

### Touch (portrait, two-thumb)

| Gesture | Action |
|---|---|
| Left half — press & drag | Floating joystick (appears where your thumb lands) |
| Right half — swipe | Dash in the swipe direction (light aim assist) |
| Right half — tap | Use power-up |
| Right half — hold (>0.25 s) | Fast-fall |

### Gamepad

| Input | Action |
|---|---|
| Left stick | Move |
| `A` / Cross | Dash |
| `B` / Circle, LB, RT | Fast-fall (hold) |
| `X` / Square | Wall kick |
| `Y` / Triangle | Use power-up |

## Modes

- **Quick play** — you vs. easy / medium / hard bots.
- **Daily challenge** — one seeded run per day; same shaft for everyone,
  local best score kept.
- **Online rooms** — create a room (6-character code + share link), lobby
  with ready-check, host-authoritative P2P sync, rematch. Bots replace
  disconnected players; the match ends cleanly if the host leaves.

## Settings

Sensitivity, control size, left-handed layout, reduce screen shake,
reduce flashing, master/music/SFX volumes, haptics, quality preset — all
persisted locally. The game auto-scales visual quality to hold 60 FPS.

## Development

Uses [Bun](https://bun.sh) (v1.4+):

```bash
bun install        # install dependencies
bun run dev        # dev server (http://localhost:5173/lumenfall/)
bun run check      # typecheck + production build
bun run preview    # serve the built bundle
```

Layout: `src/game/` (simulation) · `src/render/` (PixiJS) · `src/input/`
· `src/audio/` · `src/ui/` · `src/net/` (Trystero) · `src/config.ts`
(all tuning) · `.opencode/` (project subagents + task catalog).

## Deploy

Pushing to `main` runs `.github/workflows/deploy.yml`, which builds with
Bun and publishes `dist/` to GitHub Pages (Vite `base` is `/lumenfall/`).