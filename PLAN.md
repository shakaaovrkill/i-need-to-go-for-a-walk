# Plan
Do one task at a time. Do not start a phase until the one before it passes.

## Phase 1: stand on a street
- [x] 1.1 Load a photo by ID or coordinates. Done when: it shows in the browser.
- [x] 1.2 Draw a placeholder person. Done when: it stays put while looking around.
- [ ] 1.3 Test on real photos in 3 places. Done when: results are in HANDOFF.md.
- [x] 1.4 Ground height: camera height slider, saved. (Still needs real-photo check.)

## Phase 2: walk
- [x] 2.1 W/S and buttons walk along the photo sequence (works in the demo).
      Real photos untested. Junctions: use Mapillary's ground arrows for now.
- [x] 2.2 Character stays 5 m in front of the camera and walks up after each step.
- [ ] 2.3 Preload neighbour photos. Done when: most steps feel under 1 second on
      your internet.

## Phase 3: a real character
- [ ] 3.1 Load a CC0 rigged GLB model. Done when: it replaces the boxes.
- [x] 3.2 Idle and walk animation on the box person. (Redo for the real model.)
- [ ] 3.3 Customise skin, hair, clothes and colours. Done when: choices survive reload.

## Phase 4: NPCs
- [x] 4.1 Pool of 10 NPCs inside 45 m, reused. Tested.
- [x] 4.2 NPCs walk along the street on the pavements; stop, turn, wait.
- [~] 4.3 Automatic quality (NPC count). Built and tested. Done when: it holds
      30 fps on the owner's laptop, or the measured limit is written down.
- [ ] 4.4 NPCs hide behind cars and walls (needs depth; research first).

## Phase 5: the world
- [ ] 5.1 Mini map and place search. Done when: you can jump to a searched town.
- [ ] 5.2 Missions from a JSON file. Done when: one "go to this place" mission works.
- [ ] 5.3 Sound. Done when: footsteps and street sound can be muted.
- [ ] 5.4 Day/night tint and weather effects. Done when: they can be switched off.
