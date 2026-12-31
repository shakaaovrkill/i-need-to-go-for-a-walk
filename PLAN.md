# Plan
Status legend: `[x]` done & verified in Node/API, `[~]` implemented / needs real-browser visual check, `[ ]` planned.

## Phase 1: Seamless Starting Experience
- [x] 1.1 Centralised config (`src/config.js`) with Times Square default (`40.757417, -73.985611`), owner's public Mapillary client token, and expanding 360° connected-sequence search.
- [x] 1.2 Guarded `StartupController` (`src/startup.js`) preventing duplicate launches and ensuring clean **Try Times Square again** retry teardown.
- [x] 1.3 Clear distinction between **Live street** and **Offline demo street** fallback.
- [~] 1.4 Verify Times Square auto-launch in an incognito GitHub Pages browser session and tune default camera height.

## Phase 2: Autonomous Companion Movement & Physics
- [x] 2.1 Removed NPC crowd system (`src/npc.js`, `tests/npc.test.js`) and manual virtual joystick (`src/controls.js`).
- [x] 2.2 Fixed-substep `WalkerPhysics` (`src/physics.js`) with `1.08 m/s` relaxed pace, smooth accel/decel, shortest-arc turning, and distance-locked `stridePhase` (zero foot sliding).
- [x] 2.3 Pure 9-state `WalkerAI` (`src/walker-ai.js`) driving natural strolling, look-around glances, intersection pauses, turning acknowledgements, and subtle pedestrian reactions.
- [x] 2.4 Audited ENU coordinate & yaw math (`src/geo.js`, `src/world-layer.js`) with unit tests.
- [~] 2.5 Visual inspection of foot contact, turning, and MapillaryJS transition smoothness across 30/60/120 FPS in a real browser.

## Phase 3: Cinematic Intro & Major Intersections
- [x] 3.1 `CinematicIntro` (`src/cinematic.js`) using supported MapillaryJS `setZoom()`/`setCenter()` calls, cancellable by drag or **Skip intro**.
- [x] 3.2 OpenStreetMap Overpass major-intersection detector (`src/roads.js`) cached per ~110 m tile, deduplicated once per junction, with documented Mapillary spatial-branch fallback.
- [x] 3.3 Conversational *"Which way should we go?"* prompt showing only genuine Mapillary navigation edges (`Left`, `Straight ahead`, `Right`).
- [~] 3.4 Observe live intersection prompts and Overpass behavior while strolling Times Square in a real browser.

## Phase 4: Character & Real-Pedestrian Awareness
- [x] 4.1 Upgraded single ~1.75 m articulated companion (`src/person.js`) with procedural woven fabric textures, layered contact shadows, and 4 `AnimationClip`s (`Idle`, `Walk`, `LookAround`, `Wave`).
- [x] 4.2 Zero-dependency Mapillary MVT protobuf decoder (`src/pedestrians.js`) using real `human--person--*` / `human--rider--*` detections for subtle sidestepping, slowing, and brief waves (with toggle + documented 2D monocular limitations).
- [x] 4.3 3-level NPC-free `QualityGovernor` (`Battery`, `Balanced`, `High`) in `src/quality.js`.
- [ ] 4.4 Optional CC0 Quaternius `.glb` drop-in (`CONFIG.characterModelUrl`) and character customiser UI.

## Phase 5: Future Exploration Polish (hooks ready in `CONFIG.features` & `Game.on()`)
- [ ] 5.1 Curated city/street switcher expanding `CONFIG.locations`.
- [ ] 5.2 Subtle procedural footsteps and ambient street sound (`audio.js` subscribing to `Game.on('step')`).
- [ ] 5.3 Lightweight route journal / discoveries subscribing to `Game.on('image')`.
- [ ] 5.4 Subtle day/night grading and weather ambiance.
