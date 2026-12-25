# Lumenfall — Design Document

Every mechanic below is grounded in the shipped code; file references are
given inline. Tuning values live in exactly one place: `src/config.ts`
(`CONFIG`). Where the code and this document disagree, the code wins —
discrepancies are collected in [Known gaps](#known-gaps--design-debt).

---

## 1. Core fantasy

You are a **spark** — a mote of living light — racing down a collapsing neon
shaft while the **darkness** sinks from above. Light is not a resource you
carry *alongside* the fight; it **is** the fight: your health, your ammunition,
your speed, your size and your score multiplier are all the same number.
Spending light to attack makes you weaker and slower; stealing it from rivals
makes you stronger *and* hurts them. Every decision is a bet between staying
safe (dim, slow, low-scoring) and burning bright (fast, dangerous, targeted).

Tagline (title screen, `src/app/screens.ts`): *"Light is life · Light is
score."*

Design pillars:

1. **One number, everything** — light drives health, movement, size, and
   score (`src/game/Player.ts`).
2. **Aggression pays** — attacking converts a rival's light into yours
   (steal + refund, `src/game/World.ts`).
3. **The clock is the boss** — the darkness accelerates all match; phases and
   the Blackout finale escalate the pressure (`src/game/World.ts`).
4. **Readable neon** — bright hues on deep darkness, glow/particles/trails for
   feedback, with accessibility dials (`src/render/Renderer.ts`,
   `Settings.reduceShake/reduceFlashing`).
5. **No backend, no assets** — deterministic sim, procedural visuals/audio,
   planned serverless P2P (`src/audio/AudioEngine.ts`, `src/net/` in dev).

## 2. The shaft & the darkness loop

**Arena** (`CONFIG.shaft`): a vertical shaft 340 px wide (walls at
x = ±170), floor at y = 620, playable band from y = 20 down. Players bounce
off walls/floor/platforms with restitution 0.55; the floor guarantees a
minimum bounce so you never come to rest (`World.resolveBounds`).

**The curtain** (`CONFIG.darkness`, `World.updateDarkness`): darkness starts
at y = 20 and descends at `1.4 + 0.01·t` px/s (t = match seconds), doubled
during the Blackout. Integrated over a 3:00 match it sinks ≈505 px — nearly
the full 600 px band — so by time-expiry the playable space is a shrinking
pocket above the floor. Touching the leading edge turns you into a shadow
(§5). The curtain is both clock and wall: it converts "run away" into "push
down," where the pickups, rivals and platform bounces live.

**The loop:** drain (−1/s) forces constant light income → income comes from
wall-grinding (safe), wall-kicks (risky, near curtains of darkness), combat
(aggressive), and shadow sabotage (desperate) → score accrues at
multiplier × 8 pts/s the whole time → phases mutate the shaft every 30 s →
Blackout squeezes the endgame.

## 3. Light-as-everything economy

Light: 0–100, starts at 50 (`CONFIG.player`). What it buys:

| Property | Formula | Range | Source |
|---|---|---|---|
| Radius | `14 + 0.12·light` | 14–26 px | `Player.radius` |
| Move speed | `220 + 1.6·light` | 220–380 px/s | `Player.speed` |
| Score light-factor | `0.5 + light/100` | ×0.5–1.5 | `Player.multiplier` |
| Dash eligibility | needs ≥ 10 | — | `World.applyActions` |

Bigger radius is a real trade-off: easier to dash-hit, easier to be hit, and
pickup collision uses radius too (`World.resolvePickupCollision`).

### Sources & sinks (all `CONFIG`, applied in `src/game/World.ts`)

| | Amount | Mechanic |
|---|---|---|
| Sink | −1/s | Passive drain (`drainLight`); 0 light ⇒ shadow |
| Sink | −10 | Dash (`applyActions`) |
| Sink | −8/s | Laser contact while beam is on (`resolveHazards`) |
| Sink | −6/s | Shadow draining you (`updateShadow`) |
| Source | +10 | Dash-hit refund (`dash.refundOnHit`) |
| Source | ≤ +20 | Steal from dash-hit victim, capped at their light (`dash.stealOnHit`) |
| Source | +4/s | Edge grinding within 26 px of a wall (`light.edgeGrindPerSecond`, `resolveBounds`) |
| Source | +2 | Wall-kick chain (`light.wallKickChain`) |
| Source | +15 | Shadow revive (`light.shadowSteal`) |
| *Planned* | *+3* | *Near-miss (`light.nearMiss`) — config + event type exist, not yet emitted (see gaps)* |

Note the economy is **zero-sum where it matters**: steals move light between
players; only grinding/kicks/revives create it, and they cost position or
risk.

## 4. Combat: dash / counter / steal

Combat is one verb — **dash** (`CONFIG.dash`, `World.resolveCombat`):

- **Dash**: costs 10 light, overrides velocity at 520 px/s for 0.18 s,
  0.35 s cooldown. Usable in any direction (input-derived unit vector).
- **Dash hit** (attacker's `dashT > 0`, circles overlap): steal
  `min(20, target.light)`, refund attacker 10, attacker combos. If the
  target's light hits 0 they become a shadow mid-blow.
- **Counter**: if *both* sparks are dashing and their dash starts are within
  `counterWindow` (0.12 s) of each other, both velocities reflect
  (× −0.55), both combo, and **no light changes** — a skill skill-check that
  punishes greedy double-commits.
- Asymmetric timing wins: dash a *fraction* of a second after the rival and
  you're the attacker; too far apart and nothing happens (you just pass
  through — no body collision outside dashes).

Supporting movement verbs (all feed combos, §6):

| Move | Input | Effect | Source |
|---|---|---|---|
| Wall kick | `Q` / ✕ near wall (≤26 px) | 260 px/s impulse away + 0.5·impulse against gravity, +2 light, 0.25 s cooldown, `kickChain++` | `World.applyActions` |
| Fast-fall | hold `Shift` / Ⓑ | gravity ×2.2 and max-fall ×2.2 | `Player.integrate` |
| Platform bounce | land on crumble platform top | reflect vy ×0.55, chainAction | `World.resolveHazards` |

**Aim assist** (`src/input/InputManager.ts`): a rival within 260 px and within
60° of the dash direction bends the dash vector toward them; blend strength =
`sensitivity × CONFIG.input.aimAssist(0.6) × 0.5`. Touch swipe-dashes and
keyboard/gamepad dashes both get it.

## 5. Shadow mechanics

Losing all light — to drain, lasers, steals or the darkness itself —
converts you to a **shadow** (`World.makeShadow`): light 0, combo 0, power-up
dropped, immune to hazards and dash combat (all combat/hazard checks skip
shadows). You are not out; you are a parasite with a comeback timer
(`World.updateShadow`):

- **Seek**: drift toward the richest non-shadow rival within 220 px at
  70 px/s.
- **Sabotage**: drain the target 6/s (`light.shadowSabotagePerSecond`) while
  your revive progress builds at 0.6× that rate (3.6/s ⇒ ~4.2 s of sustained
  contact).
- **Idle**: with no target, sink at 40 px/s and build revive at 3/s (5 s).
- **Revive**: at progress ≥ 15 (`light.shadowSteal`) you pop back with 15
  light, repositioned below the darkness edge (`World.revivePlayer`).

Shadows are clamped to the shaft and can't re-enter the curtain. Design
intent: death is a setback with an active counterplay loop for *both* sides —
hunt shadows to deny them, or hide your light to starve them.

## 6. Combos

`Player.chainAction()` — window 3 s, cap ×5 (`CONFIG.combo`). Chained by:
dash start, dash hit, counter (both parties), wall kick, platform bounce,
power-up activation. Expiry resets combo to 0 (`tickCombo`).

Combo feeds the score multiplier (§9) and nothing else — notably it does
**not** grant light: `CONFIG.combo.lightPerStep` exists but is unread
(see gaps). Combos are therefore a score-engine mechanic, and the light
economy stays purely positional.

## 7. The five power-ups

Types (`src/types.ts`): `chain`, `blackhole`, `decoy`, `timeshard`, `mirror`.

**Shared rules** (implemented, `World`): host-authoritative spawns every 8 s
(`powerups.spawnInterval`), max 3 on field (`maxActive`), random type/position
in the shaft; contact pickup fills your **single** slot (held, not active);
activate with the power-up input → 6 s active window (`powerups.duration`),
then the slot empties. Only one held at a time; shadows can't hold or use.

| Power-up | Intended effect | Tuning hook |
|---|---|---|
| Chain Lightning | Zaps nearest rival(s), 3 jumps | `powerups.chainJumps`, `chainLight` (12) |
| Black Hole | Pulls rivals within 120 px | `powerups.blackHoleRadius` |
| Decoy | Spawns a fake spark | *(no config block yet)* |
| Time Shard | Slows others to ×0.5 | `powerups.timeSlow` |
| Mirror Shield | Reflects one dash, 4 s window | `powerups.shieldDuration` |

**Status:** pickup/hold/activate flow, HUD slot, event, audio and the
renderer's active-pulse are done; the *effects* themselves are not yet applied
in the sim (`World.usePowerUp` only starts the timer). Tracked as task **T6**
in `.opencode/TASKS.md`.

## 8. Shaft phases & the Blackout finale

`World.updatePhase`: phases are 30 s each (`CONFIG.phases.duration`), in the
fixed order `PHASE_ORDER` (`src/types.ts`), with a 3 s warning event before
every change (`phases.warning`) and a full-screen flash on transition
(`Renderer.trackPhase`).

| # | Phase | Sim behavior | Config |
|---|---|---|---|
| 1 | **Lasers** | 3 horizontal lanes blink on/off (period 2.2 s, 50% duty); contact −8 light/s | `laserWidth` 10, `laserPeriod` |
| 2 | **Mirrors** | 2 rotating bars (1.2 rad/s) — currently **visual only**, no collision | `mirrorSpeed` |
| 3 | **Gravity** | Gravity flips every 4 s (`gravityDir` ±1); kicks/fast-fall follow the flip | `gravityFlipInterval` |
| 4 | **Crumble** | 3 platforms, 3.5 s lifetime, respawn at random spots; bounce on top | `crumbleLifetime` |
| 5 | **Wind** | Horizontal accel `sin(0.7t)·160 px/s²`, oscillating side-to-side | `windAccel` |
| — | **Blackout** | Final 30 s: no new hazard, darkness speed ×2, dimming vignette, audio crossfade to the darker layer | `blackoutMultiplier` |

Blackout length is implicit: `matchSeconds (180) − 5 × 30 = 30 s`.
`CONFIG.phases.blackout` mirrors that value but is not read by the sim
(see gaps). Known visual/sim mismatches (renderer draws 6 laser lanes / 3
mirror bars / 4 static platforms vs. the sim's 3/2/3 dynamic ones) are
listed in gaps — the renderer is being reconciled with hitboxes by the
`render` agent.

## 9. Match structure & scoring

- **Length**: 180 s (`CONFIG.sim.matchSeconds`), fixed 60 Hz ticks
  (`sim.tickRate`), render-decoupled accumulator (`src/app/App.ts`).
- **Players**: quick play spawns you + 3 bots (4 sparks); `sim.maxPlayers` 8
  / `minPlayers` 2 frame the planned online mode.
- **Phase rotation**: §8 — five 30 s phases then Blackout.
- **Scoring** (`World.scorePlayer` + `Player.multiplier`, the actual code):

  ```
  multiplier = (0.5 + light/100) × (1 + min(combo, 5) × 0.4)   // ×0.5 … ×4.5
  score     += multiplier × 8 × dt                              // 8 pts/s base
  ```

  ⇒ 4 pts/s at empty/no-combo up to 36 pts/s at full light with a ×5 combo;
  theoretical max ≈ 6,480 over a perfect match. Shadows score nothing.
- **Results** (`src/ui/Results.ts`): placements sorted by score, tie-break by
  current light. Awards: *Most Light Banked* (current light as proxy),
  *Longest Combo* (current combo as proxy), *First Blood* (always empty —
  `Player.firstBlood` is never set; see gaps).
- **Best score**: single local best (`lumenfall.best.v1`, `App.ts`) updated on
  any match end, quick or daily; shown on the title screen.

## 10. Bots

`src/game/Bot.ts` — difficulty-scaled AI writing the *same* intent fields a
human input writes (`moveX/moveY`, `wantDash`+dir, `wantWallKick`,
`wantPowerUp`, `wantFastFall`), so bots and humans share one code path
through `World.applyActions`. All decisions flow through the seeded `RNG`,
keeping daily challenges deterministic.

| Knob | Easy | Medium | Hard |
|---|---|---|---|
| Reaction interval | 0.5 s | 0.3 s | 0.15 s |
| Aggression (dash/kick/use probability) | 0.3 | 0.6 | 0.9 |
| Darkness caution multiplier | ×0.7 | ×1.0 | ×1.25 |

(+ `reactionJitter` 0–0.08 s per decision; caution also scales by
`bots.darknessAwareness` 0.8.)

Behavior loop each decision tick (`Bot.runDecision`):

1. **Retreat check** — if above `retreatMargin`(180)·caution of the curtain,
   head for `darknessY + safeMargin`(220) and shaft center; easy bots ignore
   danger with probability `dangerIgnore·(1−aggression)` ("yolo factor").
2. **Target select** — nearest pickup (chase range 300, preferred when
   `pickupDist < rivalDist × 0.75`) vs. nearest rival (combat range 450) vs.
   edge-grind hug (chance 0.35) vs. idle drift downward.
3. **Dash** at a rival when: in range (300), aligned (dot > 0.5), not dashing
   *up* into the curtain, light ≥ cost + 15 reserve, roll < aggression. Also
   panic-dash downward when cornered, and dash to keep a dying combo alive
   (`comboMaintainWindow` 1 s).
4. **Wall kick** when near a wall and moving into it (or idling there).
5. **Power-up use** on a scaled chance (higher when retreating or a rival is
   close). **Fast-fall** when descending with floor buffer to spare.

Bots never cheat: no extra speed, no info beyond a `BotWorldView` slice
(darkness, gravity, players, pickups, time).

## 11. Online model (intended)

**Status: in development.** `trystero@^0.27` is a dependency
(`package.json`); `src/net/` (room, session, prediction, protocol) is being
built by the `net` agent and is **not yet wired into `App.ts`** — the
title-screen button is disabled ("Online — soon", `src/app/screens.ts`).
The contracts below already exist in `src/types.ts`.

Intended architecture (`.opencode/agents/net.md`, task T7 in
`.opencode/TASKS.md`):

- **Serverless P2P** over Trystero 0.27 (Nostr rendezvous signaling) — no backend
  of our own, ever. Rooms via short codes (`makeRoomCode` → `XXX-YYY`,
  `src/util/rng.ts`) or `?room=CODE` share links.
- **Host-authoritative sim**: the host runs the real `World`
  (`authoritative: true` — it owns hazard RNG and pickup spawns,
  `World.updatePickups`); clients run predicted local sims.
- **Message flow**: clients → host `InputMessage` at 60 Hz
  (`mx, my, flags[dash|fastfall|wallkick|powerup], seq, t`); host → clients
  `WorldSnapshot` (~15 Hz: darkness, phase, gravity, player snapshots,
  pickups, elapsed, over). Clients reconcile by `seq` and interpolate
  between snapshots (`src/net/prediction.ts`, in dev).
- **Lobby**: presence, names, ready toggles, host = first peer
  (`LobbyPlayer` in `src/types.ts`).
- **Resilience**: bots replace disconnected players; if the host leaves, all
  clients end the match cleanly.
- **Capacity**: up to `sim.maxPlayers` = 8 sparks (8 seat colors already
  exist, `COLORS.sparks`).

## 12. Architecture map

| Layer | Files | Notes |
|---|---|---|
| Tuning | `src/config.ts` | Every magic number; `Settings` + localStorage persistence |
| Contracts | `src/types.ts` | Snapshots, input/world messages, enums |
| Sim | `src/game/World.ts` | Fixed-step tick: darkness, phases, hazards, combat, pickups, shadows, scoring |
| Sim | `src/game/Player.ts` | Per-spark state + motion integration; pure data + physics |
| Sim | `src/game/Bot.ts` | AI intents; reads a `BotWorldView` slice (no import cycle) |
| Render | `src/render/Renderer.ts` | PixiJS 8, snapshot-driven, render-only; particles (SlotRing pool), shake, hit-stop, slow-mo, quality tiers |
| Input | `src/input/InputManager.ts` | KB/gamepad/touch → `InputState`; aim assist |
| Audio | `src/audio/AudioEngine.ts` | WebAudio synth; adaptive music driven by darkness pressure; per-event SFX |
| UI | `src/ui/Hud.ts`, `src/ui/Results.ts` (+`Settings.ts`, `Tutorial.ts` integrating) | DOM overlays, value-diffed updates, safe-area aware |
| Shell | `src/app/App.ts`, `src/app/screens.ts` | Loop, screen flow, match lifecycle, best-score persistence |
| Util | `src/util/rng.ts`, `math.ts`, `pool.ts` | mulberry32 + daily seed + room codes; helpers; ring pool |
| Net | `src/net/**` | **In development** — Trystero rooms |

Event-driven coupling: the sim emits `GameEvent`s (`World.ts`) that audio,
renderer and (future) net layers consume — no subsystem reaches into another's
state.

## Known gaps & design debt

Found while documenting (Dec 2026); listed for the coordinator, not fixed
here (docs-only change):

1. **Online mode unwired** — old README described full rooms/lobby/rematch as
   shipped; reality: disabled button, `src/net/` mid-build. (Fixed in new
   README.)
2. **Near-miss light unimplemented** — `CONFIG.light.nearMiss` (3), the
   `'nearmiss'` event type, renderer particles, audio handling and
   `Player.nearMissCd` all exist, but `World` never emits it or grants the
   light. Old README claimed it.
3. **Power-up effects unimplemented** — all five types spawn/hold/activate
   but `World.usePowerUp` only starts a timer; `chainJumps`, `chainLight`,
   `blackHoleRadius`, `timeSlow`, `shieldDuration` are unread; Decoy has no
   config block. (= task T6.)
4. **`CONFIG.combo.lightPerStep` unused** — combos grant no light.
5. **`CONFIG.phases.blackout` unused** — Blackout length is implicit
   (`matchSeconds − 5·phaseDuration`); the config value can drift stale.
6. **`sim.minPlayers`/`maxPlayers` unenforced** — quick play always spawns
   exactly 4; the bounds only matter for the future online mode.
7. **No pause key** — pause overlay exists but only `visibilitychange`
   triggers it; no Escape/P binding in `InputManager`/`App`.
8. **Settings screen not integrated (at time of writing)** — `saveSettings`
   was never called and no screen edited `Settings`; `src/ui/Settings.ts` is
   being wired in by the `ui` agent. `Settings.haptics` is not yet read by
   any code.
9. **Laser visual ≠ hitbox** — sim: 3 lanes at ¼-heights, 50%-duty blink;
   renderer: 6 lanes at ⅐-heights with different blink math
   (`Renderer.drawHazards` vs `World.rebuildHazards`/`resolveHazards`).
10. **Mirrors are visual-only** — sim builds/rotates 2 mirror bars but
    `resolveHazards` never checks them; renderer draws 3.
11. **Crumble visual ≠ sim** — sim: 3 expiring/respawning platforms at random
    positions; renderer: 4 static decorative ones.
12. **`firstBlood` never set** — field exists on `Player`/snapshot and the
    results screen shows a "First Blood" award that is always empty
    (`Results.ts` acknowledges this).
13. **`Player.hitByDashAt` write-only** — set on dash hits ("for refund
    logic"), never read.
14. **`CONFIG.effects.bloom` + `Tier.bloomLayers` unused** — no bloom pass is
    actually applied in the renderer.
15. **Quality climb-back is sticky** — auto tier upgrades only when measured
    FPS > `targetFps` (60); on a 60 Hz-vsync display the mean rarely exceeds
    60, so a degraded tier may never recover (`Renderer.updateQuality`).
16. **Daily "best" is global, not per-day** — one `lumenfall.best.v1` across
    quick + daily; daily is always medium difficulty (`App.startMatch`).
    Old README's "6-character room code" also didn't match
    `makeRoomCode`'s `XXX-YYY` format (moot until net lands).