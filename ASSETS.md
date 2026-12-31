# Assets and libraries
No external 3D `.glb` or sound files are committed yet; the single articulated companion, fabric textures, contact shadows, and offline demo street are generated procedurally in code so the app runs cleanly with zero 404 errors.
Add a row before committing any external file.

| Item | Source | Licence | Status |
|---|---|---|---|
| MapillaryJS 4.1.2 | https://github.com/mapillary/mapillary-js | MIT | Active (CDN import map) |
| Three.js 0.162.0 | https://github.com/mrdoob/three.js | MIT | Active (CDN import map, incl. `three/addons/` for `GLTFLoader`) |
| Express 5 | https://github.com/expressjs/express | MIT | Active (static HTTP server for local/hosted dev) |
| Street imagery & semantic detections (streamed, never committed) | https://www.mapillary.com | CC BY-SA 4.0 | Active via owner's public client token in `src/config.js` |
| Road hierarchy data (queried live via Overpass API, never committed) | https://www.openstreetmap.org/copyright | ODbL | Active for major-intersection classification |
| Google Fonts (`Plus Jakarta Sans`, `DM Sans`, `JetBrains Mono`) | https://fonts.google.com | SIL Open Font License 1.1 | Active (falls back to system fonts offline) |
| Articulated companion character, procedural woven fabric textures, contact shadows, demo street | Generated in code (`src/person.js`, `src/demo-pano.js`) | project licence (MIT) | Active default |
| Quaternius — Universal Base Characters | https://quaternius.com/packs/universalbasecharacters.html (also https://quaternius.itch.io) | CC0 1.0 (Public Domain) | Recommended optional drop-in `.glb` via `CONFIG.characterModelUrl` |
| Quaternius — Universal Animation Library | https://quaternius.com/packs/universalanimationlibrary.html (also https://quaternius.itch.io) | CC0 1.0 (Public Domain) | Recommended optional animation clips (`Idle`, `Walk`) |

## Using a Quaternius CC0 GLB model
1. Download the free CC0 `.glb`/`.glTF` pack from Quaternius (no account or payment required).
2. Place the rigged character file (with `Idle` and `Walk` animation clips) at `assets/characters/companion.glb`.
3. Set `characterModelUrl: 'assets/characters/companion.glb'` in `src/config.js`.
4. `src/character.js` rotates Y-up → Z-up, scales to `CONFIG.walker.heightMetres` (`1.75 m`) grounded at `z = 0`, and cross-fades clips via `THREE.AnimationMixer`.
5. Expose `/assets` in `server.js` if running via Express.

Allowed: CC0 first; CC BY with credit. Never commit raw Mixamo files or private client secrets.
Before adding external APIs: check each service's current terms and rate limits.
