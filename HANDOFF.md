# Handoff

## Done (30 Dec 2026, Claude)
- Foundation documents.
- Playable prototype: character walks (W/S, hold to repeat, on-screen buttons),
  walking animation, 10-NPC pool on the pavements, camera-height slider,
  automatic quality, demo street (no token).
- `npm test`: 19 unit tests pass (geo, quality, npc, demo-pano).
- Whole page (index.html + main.js + game) run in headless Chromium with the
  demo street, no console errors: walked forward and back, looked around,
  character lined up with the road, NPCs on the pavements.
  That test used a software renderer (slow), so its fps says nothing about
  real computers. It did show the quality governor lowering the NPC count.

## Not yet tested
- Real Mapillary photos and a real token (coordinate search, ground height).
- jsDelivr loading in a real browser (the test used local copies).
- Phones, and the owner's laptop speed.

## Next
Task 1.3: try 3 real places. For each record: coordinates, 360 or flat, do the
feet touch the ground (adjust Camera height and note the value), console errors
(F12), and what happens when walking (end of road? jump? wrong way?).
Then, in this order: real CC0 character model (3.1), junction handling
(spatial moves), customisation (3.3).

## Known limits
- Camera height is a guess (slider); it differs between cars and bikes.
- Characters are drawn in front of everything; cars and walls do not hide them.
- NPCs assume the camera is on the road centre; on a pavement photo they look
  shifted. They keep walking straight if the street bends, until re-placed.
- W/S follows one photo sequence; it does not turn corners by itself.
- Flat (non-360) photos show a narrow view, so characters may be out of sight.
- The "Multiple instances of Three.js" console warning is expected.
- How to run the headless check: serve the folder with local copies of
  mapillary-js 4.1.2 and three 0.162.0 in the import map; drive with Playwright.
