# Lumenfall — Delegatable Task Catalog

Every task below is self-contained: clear inputs, clear deliverables, one
owner agent, and a machine-checkable acceptance bar (`bun run check`
passes). Hand a task to the named agent **as-is** — the prompt in each
section is written to be paste-ready.

Agents live in `.opencode/agents/` and all run on
`nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b` (Nemotron 3.5 Super VL).
Ownership zones are enforced by agent permissions — agents do not edit
outside their zone, so tasks can run in parallel without collisions.

| Agent | Owns zone | Specialty |
|---|---|---|
| `sim` | `src/game/**`, `src/config.ts`, `src/types.ts`, `src/util/**` | Physics, light economy, combat, phases, bots |
| `render` | `src/render/**` (+ config tuning) | PixiJS 8 scene, neon FX, particles, quality scaling |
| `ui` | `src/ui/**`, `index.html` | Screens, HUD, tutorial, touch layout, safe areas |
| `audio` | `src/audio/**` | WebAudio synth SFX + adaptive music |
| `net` | `src/net/**` (+ `src/types.ts` contracts) | Trystero rooms, host-authoritative sync |
| `qa` | none (read-only) | Toolchain, diff review, determinism audit |

---

## T1 — Input layer (agent: none yet → use `sim` or build agent)

**Prompt:**
> Implement `src/input/InputManager.ts`. Keyboard (WASD/arrows, Space=dash,
> Shift=fast-fall, Q=wall kick, E=power-up), Gamepad (axes + face buttons,
> polled in `update()`), and touch: left-half floating joystick that appears
> where the thumb lands (8-directional output with aim assist toward the
> nearest rival), right-half gestures — swipe = dash in swipe direction,
> tap = use power-up, hold >150 ms = fast-fall. Multi-touch via
> `touchstart/move/end` with identifier tracking. Honor `Settings`
> (sensitivity, controlSize, leftHanded). Emit `InputMessage`-shaped intent
> (mx, my, flags, seq). Prevent default on all game touches.
> Acceptance: `bun run check` passes; no `any`; zero DOM listeners leak
> (provide `dispose()`).

## T2 — Shaft renderer (agent: `render`)

**Prompt:**
> Render the arena from a `WorldSnapshot`: shaft walls + floor
> (`CONFIG.shaft`), darkness curtain with a glowing leading edge
> (`CONFIG.darkness`, `COLORS.darkness*`), sparks sized/brightened by
> light with dash trails and combo aura, shadow ghosts, and one hazard
> visual per phase (lasers blink, mirrors rotate, platforms crumble, wind
> streaks, blackout dimming). Use `SlotRing` particle pools; additive glow;
> honor `Settings.reduceShake/reduceFlashing`. Expose
> `Renderer.sync(snapshot, events)` called once per rendered frame.
> Acceptance: `bun run check` passes; no per-frame allocations in
> `sync()`; 60 FPS target documented.

## T3 — HUD & results (agent: `ui`)

**Prompt:**
> Build the in-game HUD overlay (DOM): light bar showing health/fuel/
> multiplier in one readout, combo counter with fade, match countdown,
> mini ranking of sparks by score; and the results screen with placement,
> score breakdown and awards. Respect safe areas and portrait layout;
> pointer-events must not block game touches outside buttons.
> Acceptance: `bun run check` passes; HUD updates from a
> `updateHud(snapshot)` entry point; no layout thrash per frame.

## T4 — Audio engine (agent: `audio`)

**Prompt:**
> Implement `src/audio/AudioEngine.ts`: lazy AudioContext unlocked on
> first gesture; master/music/sfx gains from `Settings`; synth voices for
> every `GameEvent` type (dash, hit, counter, kick, nearmiss, grind,
> shadow, revive, powerup, warn, flip, end); adaptive music layers that
> thicken as darkness nears and during Blackout. API: `init()`, `unlock()`,
> `handleEvents(events)`, `setSettings()`, `dispose()`.
> Acceptance: `bun run check` passes; no exceptions when context is
> suspended; zero file assets.

## T5 — Bots (agent: `sim`)

**Prompt:**
> Implement `src/game/Bot.ts`: difficulty-scaled AI (easy/medium/hard)
> that writes the same intent fields a human input writes (moveX/moveY,
> wantDash + direction, wantWallKick, wantPowerUp, wantFastFall). Bots
> chase light, grind edges, dodge darkness, dash at rivals to steal, and
> use wall-kick chains. Seeded via `RNG` so daily challenges are
> deterministic. Also expose `BotController.attach(player, difficulty)`
> and detach on match end.
> Acceptance: `bun run check` passes; a 3-bot match runs 180 s without
> exceptions or NaN positions.

## T6 — Power-ups (agent: `sim`)

**Prompt:**
> Finish the power-up slot: pickups spawn per `CONFIG.powerups`
> (`updatePickups` + `resolvePickupCollision` exist as stubs/hooks in
> `src/game/World.ts`). Implement all five with one-slot rules and
> `powerupT` lifetimes: chain lightning (zaps nearest rivals), black hole
> (pull zone), decoy (fake spark), time shard (slows others), mirror
> shield (reflects one dash). Emit `powerup` GameEvents.
> Acceptance: `bun run check` passes; each power-up has a config block;
> effects are bounded and can't crash the tick.

## T7 — Multiplayer rooms (agent: `net`)

**Prompt:**
> Implement `src/net/Room.ts` on Trystero 0.27: create room with a
> `makeRoomCode` code, join by code or share link (`?room=CODE`), lobby
> presence + names + ready toggles, host election (first peer), 60 Hz
> input stream from clients, ~15 Hz `WorldSnapshot` broadcast from host,
> start/finish handshake, rematch. Clients predict locally and
> interpolate; host reconciles by input `seq`. Bots replace disconnects;
> if the host leaves, all clients end the match cleanly.
> Acceptance: `bun run check` passes; works with 2 tabs on one machine;
> no reliance on any server you wrote.

## T8 — Tutorial (agent: `ui` + `sim`)

**Prompt:**
> Build the 30-second interactive tutorial: scripted steps (move → dash →
> wall kick → grab power-up) with ghost prompts, gated on real player
> actions (not timers), skippable, persisted completion in localStorage
> (`lumenfall.tutorial.v1`).
> Acceptance: `bun run check` passes; steps advance only on matching
> input; works on a 390×844 viewport.

## T9 — Deploy + README (agent: none — coordinator task)

**Prompt:**
> Add `.github/workflows/deploy.yml` (build with Node 22+, upload
> `dist/`, deploy to GitHub Pages via actions/deploy-pages), and
> `README.md` with: what the game is, controls table (keyboard, touch,
> gamepad), modes, settings, local dev commands, and the Pages URL.
> Vite `base` is already `/lumenfall/`.
> Acceptance: workflow YAML is valid; `bun run check` passes; README
> documents every control scheme.

## T10 — QA sweep (agent: `qa`)

**Prompt (routine, run after every phase):**
> Run the full QA pass on the current working tree: typecheck, build,
> diff review, PixiJS-v7-API hunt, hardcoded-tuning hunt, `Math.random()`
> determinism audit. Report findings in severity order with file:line and
> a PASS / PASS WITH WARNINGS / FAIL verdict.

---

## Delegation etiquette

1. One task per agent call; paste the prompt verbatim plus any new
   context the agent can't see (fresh sessions start blank).
2. Tasks in different ownership zones can run **in parallel**
   (e.g. T2 render + T3 HUD + T4 audio + T5 bots simultaneously).
   T1/T7 touch shared contracts — run them serially or alone.
3. After each task lands: run T10 (qa), fix findings, then commit.
4. Config changes are the sim/render agents' only sanctioned window into
   shared files — review those diffs yourself before committing.