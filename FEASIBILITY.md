# Feasibility
PROVEN = the tool supports it or it was run here. NEEDS TEST = likely, unmeasured.
NOT POSSIBLE = not with these tools, money and hardware.

| Feature | Verdict | Reason / closest option |
|---|---|---|
| Show street photos | PROVEN | MapillaryJS 4.1.2 (`TransitionMode.Default`, `cache: true`, `imageTiling: true`) |
| 3D objects in the photo | PROVEN | `ICustomRenderer` (`WorldLayer`), tested with demo provider |
| Feet convincingly on real ground | NEEDS TEST | Camera height is estimated (smoothly damped slider, saved) |
| Times Square default search | NEEDS TEST | Expanding radius Graph API v4 search (`45→95→180→320 m`) preferring connected 360° sequences; needs live token test |
| Any place on Earth | NOT POSSIBLE | Only where Mapillary has coverage |
| Walk freely behind buildings | NOT POSSIBLE | Imagery only exists where photos were captured |
| Articulated human character + animation blending | PROVEN | Stylized multi-part humanoid with `THREE.AnimationMixer` Idle/Walk blending; optional CC0 Quaternius GLB loader ready |
| NPCs walking on sidewalks | PROVEN (demo) | Deterministic left/right lanes, spacing, speed profiles, smooth turns, spawn/horizon/camera fade |
| Per-pixel NPC occlusion behind photo cars/walls | NOT POSSIBLE (native) | MapillaryJS 4.1.2 `ICustomRenderer` always draws over the photo backdrop; client-side ML depth is too heavy for low-spec laptops. Closest alternative implemented: self-occlusion, layered contact shadows, horizon/lens fade, sidewalk lanes |
| Remove every real person live | NOT POSSIBLE | Too heavy; add NPCs alongside |
| Spatial left/right junction turns | PROVEN (API) | `NavigationController` listens to `spatialedges` and only unlocks left/right controls when real edges exist |
| Auto quality | PROVEN (logic) | Unit tested; real-laptop FPS still needs measurement |
| Game-style virtual thumbstick + WASD | PROVEN | Draggable spring-return controller (touch/mouse) + WASD/Arrows; never blocks drag-to-look |
| Missions, sound, saves, weather | PROVEN | Foundation hooks ready in `CONFIG.features`, `Game.on()`, and preference storage |
| Free hosting | PROVEN | Static files + optional Express server on port 3000 |
