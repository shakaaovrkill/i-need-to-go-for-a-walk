# Rules for every AI working on this app
Read this and `HANDOFF.md` before changing anything.

## Project
A calm, free browser exploration experience built on real Mapillary street photography, following **one autonomous human companion** who walks independently and asks the player for directions at major intersections.

There are **no artificial NPC crowds**. Real pedestrians visible in Mapillary photographs remain part of the environment; our companion is the only generated human in the scene.

The owner does not design: make thoughtful decisions and explain them in plain English. Ask only when you truly cannot decide.

## Owner's limits
- No money: no paid service, trial, or anything needing a bank card.
- Low-spec laptop: no Blender, Nuke, heavy ML models, or mandatory build pipelines.

## Teamwork
- The repo is the only source of truth, not chat memory.
- One task at a time, taken from `PLAN.md`.
- Do not change the architecture without writing why in `ARCHITECTURE.md`.
- Keep modules small. Plain JavaScript ES modules, no build step (GitHub Pages compatible).
- Never invent an API. Check official docs for the pinned version; state clearly if unsure or unverified.
- Never commit **private secrets**. Only the owner's public Mapillary client token (`MLY|...`) lives centrally in `src/config.js` so visitors never have to paste a token.
- Every external asset or API source goes in `ASSETS.md` with its licence before it is committed.
- After each task: update `HANDOFF.md` and `PLAN.md` and report honest test status (never claim untested browser or device checks passed).

## Performance
Do not remove core features to gain speed. Prefer: automatic quality tiers (`Battery`, `Balanced`, `High`), caching API responses by tile/image ID, zero-allocation render loops, adaptive pedestrian-detection toggling, lightweight procedural fallbacks, and avoiding heavy CSS effects (like `backdrop-filter`) over the WebGL canvas.
