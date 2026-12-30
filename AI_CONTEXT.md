# Rules for every AI working on this game
Read this and HANDOFF.md before changing anything.

## Project
Free browser game on Mapillary photos, with a customisable character and NPCs.
The owner does not design: make the decision and explain it in simple English.
Ask only when you truly cannot decide.

## Owner's limits
- No money: no paid service, trial, or anything needing a bank card.
- Low-spec laptop: no Blender, Nuke or heavy software.

## Teamwork
- The repo is the only source of truth, not any chat memory.
- One AI works on one task at a time, taken from PLAN.md.
- Do not change the architecture without writing why in ARCHITECTURE.md.
- Give complete files, not fragments, and say where each goes.
- Keep modules small. Plain JavaScript modules, no build step.
- Never invent an API. Check official docs for the pinned version; say if unsure.
- Never commit secrets. The player types their own client token.
- Every asset goes in ASSETS.md with its licence before it is committed.
- After each task: update HANDOFF.md and PLAN.md and give test steps.

## Performance
Do not remove features to gain speed. Try first: automatic quality levels, load
only what is near or in view, preload, reuse NPCs, level of detail, instancing,
compressed assets, Web Workers, stop redrawing when nothing changes, process
assets in GitHub Actions. If something cannot work, say so and offer the closest
alternative.
