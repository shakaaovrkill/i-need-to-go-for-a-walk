# Handoff

## Done (30 Dec 2026 — Autonomous Companion Evolution)
- **Removed NPC system & manual joystick completely**: deleted `src/npc.js`, `tests/npc.test.js`, and `src/controls.js`. Removed all NPC spawning, toggling, counting, and crowd-related quality adjustments across the app, HUD, `package.json`, tests, and docs. Our companion is now the only generated human in the scene.
- **Configured central public Mapillary token (`src/config.js`)**: set the owner's verified public Mapillary client token (`MLY|...`, never a private secret) so visitors load **Times Square, New York City (`40.757417, -73.985611`)** automatically with zero login or token entry. `?token=...` still works as an optional override for testing.
- **Fixed startup & Retry (`src/startup.js`, `src/main.js`)**: added `StartupController` with in-flight guarding and sequence invalidation so duplicate clicks cannot race multiple viewers and **Try Times Square again** cleanly tears down and resets state.
- **Autonomous locomotion & physics (`src/physics.js`, `src/walker-ai.js`)**:
  - Fixed-substep (`<= 0.02 s`) `WalkerPhysics` with smooth accel/decel (`1.08 m/s` relaxed pace), shortest-arc turning, lateral offset clamping, and distance-locked `stridePhase` (zero foot sliding across 30/60/120 FPS).
  - Pure 9-state `WalkerAI`: `Idle`, `StartingWalk`, `Walking`, `ApproachingIntersection`, `WaitingForDirection`, `Turning`, `WalkingAgain`, `AvoidingPedestrian`, `BriefInteraction`.
- **Major-intersection prompting (`src/roads.js`, `src/navigation.js`)**:
  - Queries OpenStreetMap Overpass API (cached per ~110 m tile) to identify genuine major crossings (`primary`/`secondary`/`tertiary`/trunk/motorway or multi-street named intersections) and ignores split segments of the same road.
  - Asks *"Which way should we go?"* once per junction with cooldown and ONLY genuine Mapillary direction edges (`Left`, `Straight ahead`, `Right`). Falls back cleanly to Mapillary spatial lateral branches when Overpass is unavailable.
- **Subtle real-pedestrian awareness (`src/pedestrians.js`)**:
  - Pure zero-dependency MVT protobuf polygon decoder for Mapillary `/{image_id}/detections` (`human--person*`, `human--rider*`).
  - Cached per image ID; drives gentle sidestepping, slight slowing, or a brief polite pause/wave with sticky passing-side hysteresis. Toggleable in the Controls drawer and automatically scaled back on `Battery`/`Balanced` quality tiers.
- **Upgraded single companion & ENU audit (`src/person.js`, `src/character.js`, `src/world-layer.js`, `src/geo.js`)**:
  - ~1.75 m tall articulated companion with procedural woven fabric textures (`SRGBColorSpace`), clothing detail, layered contact shadows, and 4 `AnimationClip`s (`Idle`, `Walk`, `LookAround`, `Wave`) scrubbed directly from `stridePhase`.
  - Audited ENU transform (`localToReferenceEnu()` + `bearingToYawRad()`), 3-point urban daylight lighting, zero-GC render loop, and full disposal.
- **Cinematic intro (`src/cinematic.js`)**: smooth arrival glide using supported MapillaryJS `setZoom()`/`setCenter()` calls, cancellable by dragging or **Skip intro**.
- **Adaptive quality without NPCs (`src/quality.js`)**: 3 tiers (`Battery`, `Balanced`, `High`) tuning shadow layering, cloth detail, pedestrian detection, and look-around frequency.
- **Companion HUD (`index.html`, `src/style.css`, `src/main.js`)**: atmospheric auto-loading launch screen, clear `Live street` vs `Offline demo` status, intersection dialogue, minimal bottom **Pause / Follow view** bar, and collapsible top-right **Controls (`H`)** drawer. No `backdrop-filter` over WebGL.
- **Comprehensive unit tests (`tests/*.test.js`)**: updated `config`, `geo`, and `quality` tests and added `physics`, `walker-ai`, `roads`, `pedestrians`, and `startup` test suites.

## Verified in this environment
- Live Mapillary Graph API v4 check with configured public token: Times Square returned 250 images including 21 real 360° panoramas.
- Live Mapillary Detections API check (`185402020504346`): returned 752 detections including 36 `human--person--individual` MVT polygons.
- Live OpenStreetMap Overpass API check (with standard `User-Agent` header): returned valid JSON highway ways for Times Square.
- Automated Node unit tests (`npm test`), syntax checks (`npm run lint`), and HTTP route checks (run at end of turn).

## Not yet verified (requires a real browser / device)
- End-to-end visual walk-through in an incognito browser on GitHub Pages confirming WebGL rendering, animation feel, intersection prompt timing, and **Try Times Square again** UX.
- Real-device laptop/phone FPS measurement across `Battery`, `Balanced`, and `High` tiers.
- Loading an external CC0 Quaternius `.glb` file via `CONFIG.characterModelUrl` (pipeline wired and untested with a real `.glb`).
- Browser-side Overpass API CORS/rate-limit behavior under heavy repeat use (curl test succeeded; graceful spatial fallback is implemented).

## Next
1. Open the published GitHub Pages link in an incognito window to verify Times Square auto-launch, cinematic intro, stride grounding, and intersection prompts end-to-end.
2. Fine-tune `CONFIG.viewer.cameraHeightDefault` and `CONFIG.walker.stepIntervalSec` after observing real Times Square panoramas.
3. Optionally drop a CC0 rigged GLB from Quaternius Universal Base Characters into `assets/characters/companion.glb`, expose `/assets` in `server.js`, and set `CONFIG.characterModelUrl`.
4. Add optional immersion modules on top of `Game.on()` hooks (`audio.js` footsteps/ambience, curated location switcher, missions).

## Known limits
- **Occlusion:** MapillaryJS 4.1.2 `ICustomRenderer` always draws custom 3D geometry on top of street photography; cars and walls in photos cannot natively occlude the companion.
- **Monocular pedestrian depth:** 2D image detections yield rough angular-height distance estimates assuming a ~1.7 m adult—used only for subtle sidestepping/slowing, not exact 3D collision.
- **Overpass availability:** Public Overpass servers can occasionally throttle requests; the app falls back automatically to Mapillary spatial-branch checks.
- **Expected console warning:** `"Multiple instances of Three.js"` comes from MapillaryJS bundling its own internal Three.js copy.
