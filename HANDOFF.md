# Handoff

## Done (30 Dec 2026)
- **Centralised configuration (`src/config.js`)**: public Mapillary client token placeholder (never a secret), default location set to **Times Square, New York City (`40.757417, -73.985611`)**, expanding search radii (`45→95→180→320 m`), character GLB hook, gameplay tuning, saved preference helpers, and reserved feature flags.
- **Automatic startup & loading screen (`src/main.js`, `index.html`, `src/style.css`)**: no longer prompts for photo IDs or coordinates. Auto-launches Times Square when a token is configured; shows a welcoming dusk launch screen with instant **Enter Demo Street** fallback and optional token connector when no token is set yet.
- **Upgraded Mapillary search (`src/imagery.js`, `src/geo.js`)**: queries Mapillary Graph API v4 with `fields=id,is_pano,sequence,compass_angle,computed_geometry`, expands outward across radii, strongly prefers 360° panoramas in connected sequences, and classifies token/network/coverage errors cleanly.
- **Navigation & transition layer (`src/navigation.js`)**: uses verified MapillaryJS 4.1.2 `TransitionMode.Default`, `imageTiling: true`, `component.cache: true`, and `sequenceedges`/`spatialedges` listeners so left/right controls only activate when genuine spatial edges exist.
- **Articulated human character & GLB loader (`src/person.js`, `src/character.js`)**: replaced box people with proportioned stylized humans (~1.72 m, sculpted torso/limbs/head/shoes, 6 hairstyles, jacket/hoodie/t-shirt, player commuter backpack, PBR materials, layered radial + directional contact shadows) driven by real `THREE.AnimationMixer` Idle/Walk clip blending. Added `src/character.js` with `GLTFLoader` ready for Quaternius CC0 Universal Base Characters (`CONFIG.characterModelUrl`).
- **Smarter deterministic NPCs (`src/npc.js`)**: left/right sidewalk lanes, personal-space spacing, 3 speed profiles (stroller/walker/commuter), smooth acceleration/deceleration, smooth turning (`turn` state), and spawn/horizon/camera-proximity opacity fading.
- **3-point lighting & rendering polish (`src/world-layer.js`)**: warm key + cool sky/ground hemisphere + rim light, zero-GC render loop, mixer updates, opacity control, safe resource disposal. Documented MapillaryJS's real `ICustomRenderer` occlusion limitation.
- **Game-style UI & virtual thumbstick (`src/controls.js`, `index.html`, `src/style.css`)**: draggable spring-return circular thumbstick (touch/mouse) + WASD/Arrow support, unboxed top-left location/compass/distance readout, collapsible top-right Controls drawer (`H`), no `backdrop-filter` over WebGL.
- **Richer procedural demo street (`src/demo-pano.js`)**: asphalt grain, amber centerlines, crosswalks, stone curbs, storefront awnings, lit shop windows, window mullions, and daylight sky glow.
- **Tests & server**: expanded unit tests (`tests/config.test.js`, `tests/geo.test.js`, `tests/npc.test.js`, `tests/quality.test.js`, `tests/demo-pano.test.js`) and updated `package.json` lint checks.

## Not yet tested
- Live Mapillary Times Square search and walking with a real public client token (needs owner's `MLY|...` token pasted in `src/config.js` or entered in the launch screen's token drawer).
- Actual MapillaryJS spatial `TurnLeft`/`TurnRight` edges on dense Times Square intersections.
- Dropping in an external Quaternius CC0 `.glb` model file (loader wired and import map includes `three/addons/`, untested with a real `.glb`).
- Real mobile phone touch ergonomics and owner's laptop frame rate.

## Next
1. Paste your public Mapillary client token into `src/config.js` (`mapillaryToken`).
2. Test Times Square startup, camera height calibration (note ideal value for Times Square captures), walking transitions, and junction spatial edges; record results here.
3. Optional: download a CC0 rigged character from Quaternius Universal Base Characters, place at `assets/characters/player.glb`, expose `/assets` in `server.js`, and set `CONFIG.characterModelUrl`.
4. Build Phase 5 modules on top of `Game.on()` hooks (`audio.js` footsteps, `missions.js`, day/night tint, weather).

## Known limits
- **Occlusion:** MapillaryJS 4.1.2 `ICustomRenderer` draws custom 3D geometry strictly on top of street photography; cars and walls in photos cannot natively hide characters. Self-occlusion between 3D characters, contact shadows, and horizon/camera fading are implemented as the strongest lightweight alternative.
- **Camera height:** estimated (slider `1.0–4.0 m`, smoothly damped and persisted).
- **Curving streets / pavement captures:** NPCs align to the inferred street axis; photos captured far off the road centreline can shift apparent pavement alignment.
- **Expected console warning:** `"Multiple instances of Three.js"` is expected because MapillaryJS bundles its own internal Three.js copy.
