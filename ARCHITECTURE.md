# Architecture
Plain HTML and ES modules. No build step. Libraries load from jsDelivr through
the import map in index.html.

| File | Job |
|---|---|
| index.html | Page, start form, HUD, library versions |
| src/main.js | Start form: real photos or the demo street |
| src/game.js | Player, controls, ties everything together |
| src/world-layer.js | Three.js drawing inside the photo viewer, once per frame |
| src/person.js | The box person and its walking pose (shared geometry) |
| src/npc.js | NPC walking rules (pure logic, tested) |
| src/quality.js | Frame-rate watcher that changes the NPC count (tested) |
| src/imagery.js | Only code that calls the Mapillary web API |
| src/geo.js | Pure maths (tested) |
| src/demo-provider.js, demo-pano.js | Fake street so the game runs with no token |

Planned, create only when needed: src/character.js (real model + customising),
src/audio.js, src/missions.js, assets/.

## How drawing works
MapillaryJS owns the canvas and camera. CharacterLayer is a "custom renderer":
MapillaryJS calls `render` with its view and projection matrices, and Three.js
draws with them. Coordinates are metres: x east, y north, **z up**. GLB models
are y-up, so rotate them 90 degrees around x when loading.

## Decisions
- MapillaryJS 4.1.2 (bundles an old Three.js for itself).
- Three.js 0.162.0 for our objects: the last line that also supports WebGL 1.
  The "Multiple instances of Three.js" console warning is expected.
- The photos have no depth we rely on, so ground height is estimated.
- NPCs only walk along the street direction on the pavement strips (4 to 7 m
  from the centre line). We have no building map, so this keeps them out of walls.
- Quality adapts by changing the NPC count (2 to 10). The Three.js renderer
  shares MapillaryJS's canvas, so resolution is left to MapillaryJS.
- After each step the character is 2 m behind its spot and walks up to it,
  so the walk animation plays and it stays in front of the camera.
- Walking forward/back picks the next/previous photo in the sequence by
  comparing where you look with the photo's heading (geo.js walkDirection).
- The demo street is a custom MapillaryJS data provider, so the real code path
  (viewer, custom renderer, navigation) is exercised without a token.
