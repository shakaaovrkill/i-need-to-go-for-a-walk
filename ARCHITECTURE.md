# Architecture
Plain HTML, CSS, and JavaScript ES modules with **no build step**. Libraries load from jsDelivr via the import map in `index.html`, compatible with both GitHub Pages and the Express static server (`server.js` on port `3000`).

| File | Job |
|---|---|
| `server.js` | Minimal Express 5 static server (`/` + `/src`) bound to `0.0.0.0:3000` |
| `index.html` | Page shell, atmospheric auto-loading screen, companion HUD, intersection prompt, collapsible Controls drawer (`H`), import map |
| `src/config.js` | Central configuration: owner's public Mapillary client token, Times Square default (`40.757417, -73.985611`), expanding search radii, `walker` physics constants, `roads` & `pedestrians` settings, preference helpers |
| `src/startup.js` | Pure `StartupController` guarding against duplicate concurrent launches, invalidating stale runs, and resetting state cleanly on Retry or error |
| `src/main.js` | Auto-start flow (Times Square live street with clean offline demo fallback), event wiring, safe DOM updates (`textContent`/`replaceChildren`), HUD & drawer |
| `src/imagery.js` | Mapillary Graph API v4 search (`findBestStartImage` across expanding radii preferring connected 360° panoramas + error classification) |
| `src/navigation.js` | MapillaryJS 4.1.2 edge-aware navigation (`sequenceedges`, `spatialedges`, `moveDir`, `TransitionMode.Default`), exposing genuine `Left`/`Straight`/`Right` options and continuation steering |
| `src/physics.js` | Pure fixed-substep (`MAX_SUBSTEP = 0.02s`) `WalkerPhysics`: smooth accel/decel, shortest-arc turning, lateral offset clamping, and distance-locked `stridePhase` (zero foot sliding across 30/60/120 FPS) |
| `src/walker-ai.js` | Pure 9-state `WalkerAI` (`Idle`, `StartingWalk`, `Walking`, `ApproachingIntersection`, `WaitingForDirection`, `Turning`, `WalkingAgain`, `AvoidingPedestrian`, `BriefInteraction`) |
| `src/roads.js` | OpenStreetMap Overpass API road-hierarchy fetcher (cached per ~110 m tile), pure `extractMajorIntersections()`, and `evaluateIntersectionPrompt()` with dedupe, cooldown, and Mapillary spatial-branch fallback |
| `src/pedestrians.js` | Pure zero-dependency Mapillary MVT protobuf polygon decoder (`decodeMvtBounds`), monocular distance estimator, cached `/{image_id}/detections` loader, and hysteresis-friendly avoidance evaluator |
| `src/cinematic.js` | `CinematicIntro` arrival sequence using supported MapillaryJS 4.1.2 `setZoom()`/`setCenter()` calls, auto-cancelling on drag or Skip, plus `recenter()` |
| `src/character.js` | Companion loader (`createCompanionCharacter()`): optional CC0 rigged GLB via `GLTFLoader` with automatic fallback to `src/person.js` |
| `src/person.js` | Single articulated human companion (~1.75 m tall) with procedural woven fabric textures (`SRGBColorSpace`), clothing detail, layered contact shadows, and 4 `AnimationClip`s (`Idle`, `Walk`, `LookAround`, `Wave`) scrubbed from `stridePhase` |
| `src/world-layer.js` | Three.js `ICustomRenderer` inside MapillaryJS for the single companion: `localToReferenceEnu()` + `bearingToYawRad()`, 3-point daylight lighting, shadow mode switching, zero-GC render loop, disposal |
| `src/game.js` | Coordinator tying together viewer, `NavigationController`, `WalkerPhysics`, `WalkerAI`, `CinematicIntro`, `roads.js`, `pedestrians.js`, `QualityGovernor`, event bus (`on`/`emit`), and clean `dispose()` |
| `src/quality.js` | Pure 3-level `QualityGovernor` (`Battery`, `Balanced`, `High`) tuning shadow layering, cloth detail, pedestrian detection, and look-around frequency (no NPC counts) |
| `src/geo.js` | Pure ENU coordinate & angle helpers (`shortestAngleDelta`, `rotateToward`, `bearingToYawRad`, `fromMetres`, `localToReferenceEnu`, `bearingBetweenLngLat`, `classifyRelativeTurn`, `rankImages`, `damp`) |
| `src/demo-provider.js`, `src/demo-pano.js` | Procedural 360° offline street running through the exact same MapillaryJS viewer, navigation, physics, and AI stack when live imagery is unavailable |

## Why the architecture changed (autonomous companion evolution)
The previous multi-NPC crowd prototype (`src/npc.js`) and manual virtual thumbstick (`src/controls.js`) were removed completely. The experience now centres on following **one autonomous companion** at a relaxed `1.08 m/s` pace, pausing at genuine intersections to ask the player which real branch to take, and reacting subtly to real pedestrians visible in Mapillary photographs.

## Coordinate system & scale audit
- World axes match MapillaryJS topocentric **ENU**: **`+x` = East, `+y` = North, `+z` = Up** (metres).
- Bearings are degrees clockwise from North (`0 = N, 90 = E, 180 = S, 270 = W`).
- The companion mesh faces `+Y` at `rotation.z = 0`, so `bearingToYawRad(bearingDeg)` returns `-(bearingDeg * Math.PI) / 180`.
- `geodeticToEnu()` converts the street `origin` into the viewer `reference` frame **once**; `localToReferenceEnu()` then adds local `{ x, y, z }` metres directly (preventing double transforms).
- Companion height is `1.75 m`, grounded flush at `z = 0`.
- `WalkerPhysics` uses fixed `<= 0.02 s` sub-steps and advances `stridePhase` strictly by `distanceTravelled / strideLength`, which `src/person.js` scrubs onto the paused `Walk` clip so feet never slide across 30/60/120 FPS.

## Honest technical limitations
1. **MapillaryJS 4.1.2 occlusion:** `ICustomRenderer` only supports `RenderPass.Opaque` and draws custom 3D geometry strictly over the street photography backdrop. Native per-pixel occlusion behind cars, walls, or real pedestrians in the photo does **not** occur. Self-depth testing, layered contact shadows, and ground calibration are used as the strongest lightweight alternative.
2. **2D monocular pedestrian awareness (`src/pedestrians.js`):** Mapillary's `detections` endpoint returns base64-encoded MVT polygons in 2D image coordinates (`human--person--*`, `human--rider--*`). Distances are monocular estimates assuming a ~1.7 m standing adult, so they are intentionally used only for gentle sidestepping, slight slowing, or a brief nod—never claimed as exact 3D collision detection.
3. **Intersection detection fallback (`src/roads.js`):** Overpass API classifies major crossings using OpenStreetMap road hierarchy and caches results per ~110 m tile. If Overpass is unreachable or rate-limited, the app falls back to prompting only when Mapillary reports genuine lateral branches alongside a straight edge.
4. **Public token & browser warnings:** `src/config.js` holds the owner's public Mapillary client token (never a private secret). The `"Multiple instances of Three.js"` console warning is expected because MapillaryJS bundles its own internal Three.js copy.
5. **No `backdrop-filter` over WebGL:** HUD surfaces use clean translucent solid fills to keep low-spec laptops and software WebGL responsive.
