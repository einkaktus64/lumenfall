# .opencode — Lumenfall subagent setup

Project-local OpenCode agents (V2 format). All run on
**Nemotron 3.5 Super VL** — `nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b`.

```
.opencode/
  agents/
    sim.md      gameplay simulation (physics, light, combat, phases, bots)
    render.md   PixiJS 8 rendering (arena, neon FX, particles, quality)
    ui.md       screens, HUD, tutorial, touch layout, safe areas
    audio.md    WebAudio synth SFX + adaptive music
    net.md      Trystero P2P rooms, host-authoritative sync
    qa.md       read-only verification: toolchain, diffs, determinism
  TASKS.md      catalog of paste-ready delegatable tasks (T1–T10)
```

## Using them

Ask the primary agent, e.g.:

- "Use the render agent to do T2."
- "Delegate T5 (bots) to the sim agent."
- "Run a QA sweep with the qa agent."

`TASKS.md` has the full prompt for each task — they're written to be
pasted as-is into a fresh subagent session. Ownership zones in each
agent's `permissions` keep parallel tasks from colliding.

## Notes

- Agent files: `.opencode/agents/<name>.md`, frontmatter (`description`,
  `mode: subagent`, `model`, `permissions`) + body = system prompt.
- `qa` has edit denied on purpose — it reports, it doesn't fix.
- Model ref format is `providerID/modelID`; this project's provider id is
  `nvidia`, and the model id itself is namespaced
  (`nvidia/nemotron-3.5-super-vl-120b-a12b`), hence the doubled prefix.