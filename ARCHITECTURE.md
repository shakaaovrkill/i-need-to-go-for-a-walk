# Architecture
Plain HTML and ES modules with no build step. Libraries load from jsDelivr through the import map in `index.html`, served locally/hosted by `server.js` (Express on port 3000).

| File | Job |
|---|---|
| `server.js` | Minimal Express static server (`/` + `/src`) bound to `0.0.0.0:3000` |
| `index.html` | Page shell, atmospheric launch/loading screen, minimal HUD, Controls drawer, virtual thumbstick, import map |
| `src/config.js` | Central configuration: public Mapillary token placeholder, Times Square default location, search radii, tuning constants, preference helpers, feature flags |
| `src/main.js` | Automatic launch flow (Times Square if token configured, welcoming demo fallback otherwise), location switching, error handling |
| `src/imagery.js` | Only module calling Mapillary Graph API v4 (`findBestStartImage` with expanding radii + error classification) |
| `src/navigation.js` | MapillaryJS 4.1.2 edge-aware navigation (`sequenceedges`, `spatialedges`, `moveDir`, `TransitionMode.Default`, cache enabled) |
| `src/controls.js` | Game-style draggable virtual thumbstick (touch & mouse) + WASD/Arrow keyboard bindings gated by real spatial edges |
| `src/game.js` | Core coordinator: damped player locomotion, event bus (`on`/`emit`), NPC crowd, quality governor, saved prefs, clean `dispose()` |
| `src/character.js` | Dual-mode player character loader: optional CC0 GLB via `GLTFLoader` with automatic fallback to `src/person.js`, plus saved appearance helpers |
| `src/person.js` | Articulated stylized human (~1.72 m, PBR materials, 6 hairstyles, outfits, backpack/crossbody, layered contact shadow, `THREE.AnimationMixer` Idle/Walk blending) |
| `src/npc.js` | Deterministic sidewalk-lane `Crowd` simulation with spacing checks, speed profiles, smooth turning, and spawn/horizon/camera opacity fading (pure logic, tested) |
| `src/world-layer.js` | Three.js `ICustomRenderer` inside MapillaryJS: 3-point urban daylight lighting, `AnimationMixer` driving, opacity fading, zero-GC render loop, disposal |
| `src/quality.js` | Frame-rate governor adjusting active NPC count (2–10) cleanly (pure logic, tested) |
| `src/geo.js` | Pure maths: coordinates, distances, shortest-arc angle lerping, bbox builder, sequence-aware 360° image ranking, damping (tested) |
| `src/demo-provider.js`, `src/demo-pano.js` | Procedural 360° street data provider so the real viewer/navigation/renderer stack runs offline with no token |

Planned expansion hooks (reserved in `CONFIG.features` and `Game.on()`):
- `src/audio.js` (footsteps triggered by `step` / `image` events + ambient street bed)
- `src/missions.js` (objectives subscribing to `image` / `distanceWalked`)
- `src/weather.js` / day-night grading layer
- `src/minimap.js` (future location browser driven by `CONFIG.locations`)

## How drawing & coordinates work
MapillaryJS owns the canvas and camera. `WorldLayer` implements `ICustomRenderer` (`RenderPass.Opaque`) and receives view/projection matrices every frame.
Coordinates are metres in topocentric ENU: **x = east, y = north, z = up**.
GLB models are Y-up facing +Z, so `src/character.js` rotates them `+90°` around X and grounds `box.min.z = 0`.

## Research findings: Depth & Occlusion in MapillaryJS 4.1.2
- Official MapillaryJS documentation confirms that `ICustomRenderer` only supports `RenderPass.Opaque` and renders street photography as a background layer.
- **Native per-pixel occlusion between custom 3D characters and cars, people, or walls inside the photo does NOT occur.** Custom objects always draw on top of the street photo.
- Mapillary's Structure-from-Motion (SfM) point clouds/meshes are sparse, vary widely by capture, and do not capture moving vehicles or pedestrians cleanly. Real-time client-side ML monocular depth estimation would be far too heavy for low-spec laptops.
- **Implemented practical alternative:**
  1. Accurate WebGL self-depth testing (`depthWrite: true`) so the player and NPCs properly occlude each other.
  2. Layered radial + directional ground contact shadows anchoring every shoe sole to `z = 0`.
  3. Distance-based atmospheric horizon fade (`30–45 m`), spawn fade-in, and camera-lens proximity fade (`2.0–3.4 m`) so NPCs never pop harshly over distant buildings or clip through the camera.
  4. Deterministic sidewalk lane placement (`4.0–7.0 m` from the road centreline) with smooth steering and turning so NPCs stay out of assumed building fronts.

## Key decisions
- **MapillaryJS 4.1.2** with `imageTiling: true`, `component.cache: true`, and `TransitionMode.Default` so neighbouring imagery and transition meshes prefetch smoothly.
- **Three.js 0.162.0** (last line supporting WebGL 1 fallback; the `"Multiple instances of Three.js"` console warning is expected because MapillaryJS bundles its own internal Three.js).
- **No `backdrop-filter`** over the active WebGL canvas so software WebGL and low-spec laptops remain responsive.
- **Centralised public token** in `src/config.js` (never a client secret). Priority: `CONFIG.mapillaryToken` → `?token=...` URL param → saved `localStorage` override.
- **Honest navigation controls:** Left/right directional indicators on the virtual thumbstick stay hidden/disabled unless MapillaryJS actually reports `TurnLeft`/`TurnRight`/`StepLeft`/`StepRight` spatial edges.
- **Demo street** uses a custom MapillaryJS `DataProviderBase`, exercising the exact same viewer, navigation, lighting, character, and crowd systems offline.
