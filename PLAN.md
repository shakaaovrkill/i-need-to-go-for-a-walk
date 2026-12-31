# Plan
Do one phase at a time. Status legend: `[x]` done, `[~]` implemented / needs live-token test, `[ ]` planned.

## Phase 1: Stand on a street
- [x] 1.1 Centralised config (`src/config.js`) with Times Square default (`40.757417, -73.985611`) and expanding 360° connected-sequence search.
- [x] 1.2 Atmospheric launch/loading screen with demo street fallback (no photo ID or coordinate prompt).
- [~] 1.3 Test on real Mapillary photos in Times Square + 2 other cities with owner's public token. Record findings in `HANDOFF.md`.
- [x] 1.4 Smoothly damped ground/camera height slider, persisted in `localStorage`.

## Phase 2: Walk smoothly
- [x] 2.1 W/S + Arrow keys + game-style virtual thumbstick walking along sequences.
- [x] 2.2 Smooth catch-up locomotion with damped speed easing and shortest-arc heading turns.
- [x] 2.3 Native MapillaryJS caching (`component.cache: true`, `imageTiling: true`, `TransitionMode.Default`) enabled; real-world step latency still to measure.
- [~] 2.4 Edge-aware junction turns (`spatialedges` unlocks left/right only when supported). Needs live intersection check.

## Phase 3: A real character
- [x] 3.1 Articulated stylized human replacing boxes (`src/person.js`), plus `GLTFLoader` pipeline (`src/character.js`) ready for CC0 Quaternius Universal Base Characters `.glb`.
- [x] 3.2 `THREE.AnimationMixer` Idle and Walk clip cross-fading scaled to actual movement speed.
- [~] 3.3 Appearance data model & persistence (`skin`, `hair`, `hairStyle`, `top`, `topStyle`, `bottom`, `shoes`, `accessory`) ready; customiser UI pending.

## Phase 4: NPCs
- [x] 4.1 Pool of 10 NPCs inside 45 m, reused without runtime allocation.
- [x] 4.2 Deterministic sidewalk lanes, personal-space spacing, speed profiles, smooth turning, and spawn/horizon/camera opacity fading.
- [~] 4.3 Automatic quality governor (2–10 NPCs). Unit tested; needs real-laptop FPS measurement.
- [x] 4.4 Occlusion research completed: native per-pixel photo occlusion is not possible in MapillaryJS 4.1.2 `ICustomRenderer`. Strongest practical alternative implemented (self-depth occlusion, layered contact shadows, horizon/lens fade).

## Phase 5: The world (foundation hooks ready in `CONFIG.features` and `Game.on()`)
- [ ] 5.1 Curated location switcher + place search (drawer already supports coordinate jump + Times Square/Demo switching).
- [ ] 5.2 Missions from a JSON file subscribing to `Game.on('image')`.
- [ ] 5.3 Procedural footsteps & ambient street sound (`audio.js`) subscribing to `Game.on('step')`.
- [ ] 5.4 Day/night colour grading and subtle weather effects.
