# Feasibility
PROVEN = supported by the pinned library or verified live here. NEEDS TEST = implemented, needs real-browser/device measurement.
NOT POSSIBLE = not achievable within current tools, zero budget, and low-spec laptop constraints.

| Feature | Verdict | Reason / closest option |
|---|---|---|
| Show real street photos | PROVEN | MapillaryJS 4.1.2 (`TransitionMode.Default`, `cache: true`, `imageTiling: true`) |
| Times Square auto-launch with public token | PROVEN (API) / NEEDS TEST (browser) | Live Graph API v4 returned 250 images including 21 real 360° panoramas; needs incognito GitHub Pages visual check |
| 3D companion in the photo | PROVEN | `ICustomRenderer` (`WorldLayer`) with audited ENU coordinates (`localToReferenceEnu` + `bearingToYawRad`) |
| Autonomous strolling & zero foot sliding | PROVEN (logic) / NEEDS TEST (visual) | Fixed-substep `WalkerPhysics` + 9-state `WalkerAI`, unit tested across 30/60/120 FPS; needs visual walk check |
| Cinematic arrival sequence | PROVEN (API) / NEEDS TEST (visual) | Uses supported MapillaryJS `setZoom()`/`setCenter()`, cancellable on drag or Skip |
| Major-intersection prompts | PROVEN (API & logic) / NEEDS TEST (visual) | Live Overpass API query verified for Times Square; dedupe/cooldown/fallback unit tested |
| Subtle reactions to real pedestrians | PROVEN (API & logic) / NEEDS TEST (visual) | Live Mapillary `detections` API returned 36 `human--person--individual` MVT polygons for sample Times Square pano; **2D monocular estimate only** (not exact 3D collision) |
| Per-pixel occlusion behind photo cars/walls | NOT POSSIBLE (native) | MapillaryJS 4.1.2 `ICustomRenderer` only supports `RenderPass.Opaque` and always draws over the photo backdrop. Closest practical approach: layered contact shadows, self-depth, and ground calibration |
| Feet convincingly on real ground | NEEDS TEST | Camera height is estimated (smoothly damped `1.0–4.0 m` slider, persisted) |
| Any place on Earth | NOT POSSIBLE | Only where Mapillary has street coverage |
| Walk freely off-road / behind buildings | NOT POSSIBLE | Imagery only exists along captured sequences and spatial edges |
| Adaptive quality (no NPCs) | PROVEN (logic) / NEEDS TEST (device) | 3-level `QualityGovernor` (`Battery`, `Balanced`, `High`) unit tested; real-laptop FPS still to measure |
| Optional CC0 GLB character | NEEDS TEST | `GLTFLoader` pipeline wired in `src/character.js` with procedural fallback; untested with a real `.glb` |
| Free hosting | PROVEN | Plain ES modules (GitHub Pages compatible) + minimal Express server on port 3000 |
