# Feasibility
PROVEN = the tool supports it or it was run here. NEEDS TEST = likely, unmeasured.
NOT POSSIBLE = not with these tools, money and hardware.

| Feature | Verdict | Reason / closest option |
|---|---|---|
| Show street photos | PROVEN | MapillaryJS |
| 3D objects in the photo | PROVEN | Custom renderer, run with test photos |
| Feet convincingly on real ground | NEEDS TEST | Height is estimated |
| Any place with coverage | NEEDS TEST | Search works by coordinates; quality varies |
| Any place on Earth | NOT POSSIBLE | No photos, no street |
| Walk freely, behind buildings | NOT POSSIBLE | Only where photos were taken |
| NPCs walking | PROVEN (demo) | 10 NPCs, pavement-only, reused; real photos untested |
| NPCs hidden behind cars and walls | NEEDS TEST | Photo depth data is rough |
| Remove every real person live | NOT POSSIBLE | Too heavy; add NPCs alongside |
| Realistic customisable character | NEEDS TEST | Box person now; need a light CC0 model |
| Auto quality | PROVEN (logic) | Unit tested; speed on owner's laptop unknown |
| Walk along photos with W/S | PROVEN (demo) | Real photos untested; junctions need arrows |
| Missions, sound, saves | PROVEN | Standard browser features |
| Weather and day/night | NEEDS TEST | Tint and particles only; photos don't change |
| Free hosting | PROVEN | GitHub Pages on a public repo |
