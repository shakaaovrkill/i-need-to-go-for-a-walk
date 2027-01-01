# I Need To Go For A Walk

Explore bounded real-world neighbourhoods through 360° panoramic viewpoints, discover local buildings and businesses with camera-aware floating discovery tags and verified brand logos, and interactively select anything on screen for multi-engine, context-aware visual research backed by public open data.

Google AI Studio is the current source of truth for this implementation. There are **no artificial characters, no NPC crowds, no simulated walking, and no bottom navigation arrow bars**.

## Key capabilities
1. **Staged AI Startup & Persistent Model Registry (`src/model-registry.js`)**:
   - **Core Ready** initializes app shell, IndexedDB (`walk_explorer_db`), and **PaddleOCR PP-OCRv6** (`PP-OCRv6_small` ~32.7 MB / `PP-OCRv6_tiny` ~6.6 MB), warmed up sequentially.
   - **Advanced Vision (`Qwen3-VL-2B-Instruct-ONNX`, pinned `5dc9194ba42fa62c2f1440d98a71f7cd5280afe2`, ~1.38 GB q4f16)** is strictly hardware-evaluated (`WebGPU` + `>= 6 GB` RAM), downloaded safely file-by-file into `walk-explorer-models-v1` Cache Storage without re-downloading on refresh, and pre-cacheable/clearable from Settings without touching Saved Discoveries.
2. **Installable PWA & Multi-Layer Offline Architecture (`manifest.json`, `service-worker.js`, `src/pwa.js`, `src/idb-store.js`)**:
   - Caches static app assets (`walk-explorer-shell-v1`), immutable AI model weights (`walk-explorer-models-v1`), and bounded thumbnails (`walk-explorer-media-v1`) with an `offline.html` fallback, clean update banner, offline status pill, and iOS Add-to-Home-Screen guide.
   - Structured `walk_explorer_db` IndexedDB persists exploration caches, place caches, model manifests, saved discoveries, search history, learning rules, and preferences safely.
3. **Explicit Geolocation Consent & Local Search Priority (`src/location-service.js`, `src/places.js`)**:
   - Zero automatic geolocation prompts on startup; tapping **Use my location** / **Near me** opens a transparent `#geo-consent-modal`, reverse-geocodes via Photon, and prioritizes local branches (e.g. `KFC` near Kampala, Uganda) while respecting explicit city overrides (`KFC Tokyo`).
4. **Verified Business Logo Pipeline (`src/business-intel.js`, `src/research-panel.js`)**:
   - Resolves multi-tier brand logos (`Wikidata P154` → official website favicons → crisp category SVG fallback) across Research Panel headers, discovery toasts, Nearby Places, and Search results.
5. **Interactive 3-Tier Minimap, Clean Selection (`S`) & Responsive Layout (`src/style.css`)**:
   - Collapsible minimap header (`Hide`/`Show`), expandable mobile Research Panel bottom sheet (`Half`/`Full`/`Minimise`/`Close`), formal `--z-*` layering, `>= 44 px` mobile touch targets, and zero-overlap HUD placement verified from `1440×900` down to `320×568`.

## Run it
There is no build step.

- **Online (GitHub Pages):** deploy from `main` `/ (root)`. Relative `./` asset and service-worker paths work both at root `/` and under repository subpaths.
- **Locally (Node.js):** `npm start`, then open `http://localhost:3000`.
- **Locally (Python):** `python -m http.server 8000`, then open `http://localhost:8000`.

## Public Mapillary token
The owner's **public** Mapillary client token (`MLY|...`) is configured once in `src/config.js` (never a private client secret). You may pass `?token=MLY|...` or `?demo=1` in the URL for local testing.

## Tests & lint
```bash
npm test
npm run lint
```

## Privacy & safety
- Individuals (`human--*`) and licence plates (`*license-plate*`) are excluded from object detection and research.
- Browser geolocation runs only after explicit confirmation in `#geo-consent-modal`; camera and microphone permissions are never requested.
- External URLs, redirects, and logo sources are strictly validated (`http:`/`https:` public domains only).
- User corrections and saved snapshots stay strictly local on the user's device.

## Attribution
- Street viewpoints, metadata & semantic detections: [Mapillary](https://www.mapillary.com) contributors (**CC BY-SA 4.0**).
- Live autocomplete & reverse geocoding: [Photon](https://photon.komoot.io) by Komoot (**OpenStreetMap** data, **ODbL**).
- Geocoding fallback, building footprints & public places: [OpenStreetMap](https://www.openstreetmap.org/copyright) via Nominatim & Overpass API mirrors (**ODbL**).
- Structured entity metadata & summaries: [Wikidata](https://www.wikidata.org) (**CC0**) and [Wikipedia](https://www.wikipedia.org) (**CC BY-SA 4.0**).
- Local browser OCR, QR decoding & optional vision: [PaddleOCR.js](https://github.com/PaddlePaddle/PaddleOCR) (Apache-2.0), [Tesseract.js](https://github.com/naptha/tesseract.js) (Apache-2.0), [jsQR](https://github.com/cozmo/jsQR) (Apache-2.0), and [Transformers.js v4](https://github.com/huggingface/transformers.js) (Apache-2.0).
