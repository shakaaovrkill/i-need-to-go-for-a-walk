# I Need To Go For A Walk

A calm, free, open-source browser experience: accompany an autonomous human companion on a leisurely stroll down real-world streets powered by Mapillary 360° photography.

**Status:** playable companion prototype. One articulated human companion walks independently along real Mapillary street sequences (starting in Times Square, New York City by default), pauses politely at major intersections to ask which way to go, reacts subtly to nearby real pedestrians detected in the street photos, and adapts visual polish to your laptop.

There are **no artificial NPC crowds**. The real pedestrians visible in Mapillary's street photography remain part of the environment, and our companion is the only generated human in the scene.

**Controls:**
- Sit back and watch — walking is automatic (`~1.08 m/s` relaxed pace).
- **Drag** anywhere on the street to look around.
- At major intersections, pick one of the **real available directions** (`Left`, `Straight ahead`, or `Right`) when asked *"Which way should we go?"*.
- Bottom bar: **Pause / Resume** and **Follow view** (recentre).
- Top-right **Controls (`H`)**: switch streets, jump to coordinates, toggle **Pedestrian awareness**, adjust **Camera height** (`1.0–4.0 m`), or enter the clearly labeled **Offline demo street**.
- During the opening arrival glide, click **Skip intro** or drag the view to take over immediately.

## Run it
There is nothing to build.

**Online (GitHub Pages):** open Settings → Pages → "Deploy from a branch", choose `main` and `/ (root)`, save, and open the published URL. Visitors load Times Square directly without entering a token or coordinates.

**Locally (Node.js):** run `npm start` and open `http://localhost:3000`.

**Locally (Python static server):** run `python -m http.server 8000` in this folder and open `http://localhost:8000` (double-clicking `index.html` will not work because ES modules require HTTP).

## Public Mapillary token
The owner's **public** Mapillary client token (`MLY|...`) is configured once in `src/config.js` so visitors do not need an account. Never put a private client secret anywhere in the repository. For testing a different token locally, you may pass `?token=MLY|...` in the URL.

## Offline demo street
If live imagery cannot be reached (or you choose **Explore offline demo street**), the app runs a clearly labeled procedural 360° street through the exact same MapillaryJS viewer, physics, AI, and rendering stack. The demo is never disguised as real photography.

## Tests
Run the pure Node unit tests and syntax checks:

```bash
npm test
npm run lint
```

## Attribution
- Street imagery is streamed from [Mapillary](https://www.mapillary.com) contributors (**CC BY-SA 4.0**). Keep the on-screen credit visible.
- Major road intersection classification uses [OpenStreetMap](https://www.openstreetmap.org/copyright) data via the Overpass API (**ODbL**).
