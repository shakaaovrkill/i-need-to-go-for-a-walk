# Assets and libraries
Custom vector/PNG app icons and plain ES modules only; no large external 3D models, video assets, or proprietary bundles are committed.

| Item | Source | Licence | Status |
|---|---|---|---|
| PWA App Icons (`icons/icon.svg`, `icon-192.png`, `icon-512.png`, `icon-maskable-512.png`, `apple-touch-icon-180.png`) | Generated locally for Walk Explorer (`manifest.json`) | Project licence (MIT) | Active (verified HTTP 200 & real PNG binaries) |
| MapillaryJS 4.1.2 | https://github.com/mapillary/mapillary-js | MIT | Active (CDN import map) |
| PaddleOCR.js `@paddleocr/paddleocr-js@0.4.2` (`PP-OCRv6_small` ~32.7 MB / `PP-OCRv6_tiny` ~6.6 MB) | https://github.com/PaddlePaddle/PaddleOCR | Apache-2.0 | Engine A primary browser OCR (`onnxruntime-web@1.24.3`, persistent in `walk-explorer-models-v1`) |
| Tesseract.js 5 | https://github.com/naptha/tesseract.js | Apache-2.0 | Engine B independent cross-check & recovery OCR (jsDelivr ESM) |
| `@huggingface/transformers@4` (`Qwen3-VL-2B-Instruct-ONNX` rev `5dc9194ba42fa62c2f1440d98a71f7cd5280afe2` ~1.38 GB q4f16 across 13 files & `Florence-2-base-ft` ~340 MB) | https://github.com/huggingface/transformers.js | Apache-2.0 | Engines C & D hardware-gated (**Advanced Vision** / **Deep Visual AI**; WebGPU + `>= 6 GB` RAM for Qwen3-VL) |
| jsQR 1.4.0 | https://github.com/cozmo/jsQR | Apache-2.0 | Lazy-loaded on explicit Research click (jsDelivr) |
| Express 5 | https://github.com/expressjs/express | MIT | Active (static HTTP server on port 3000) |
| Street viewpoints, native/high-res photos & semantic detections (streamed, never committed) | https://www.mapillary.com | CC BY-SA 4.0 | Active via owner's public client token in `src/config.js` |
| Live autocomplete & opt-in reverse geocoding | https://photon.komoot.io | ODbL (OSM data) | Active for destination autocomplete (`lang=en`) & post-consent local city lookup |
| Geocoding fallback & buildings/POIs | `nominatim.openstreetmap.org`, `maps.mail.ru`, `overpass-api.de` (OpenStreetMap) | ODbL | Active fallback & spatial discovery |
| Structured public entity metadata, logos & summaries | https://www.wikidata.org, https://en.wikipedia.org, https://commons.wikimedia.org | CC0 / CC BY-SA 4.0 / Per-file CC | Active (`Wikidata P154` prioritized for official brand logos + official site favicons fallback) |
| Google Fonts (`Plus Jakarta Sans`, `DM Sans`, `JetBrains Mono`) | https://fonts.google.com | SIL Open Font License 1.1 | Active (falls back cleanly to system fonts offline) |
| 3-tier minimap SVG, inline tag icons, floating discovery tags, and offline Demo Avenue | Generated in code (`src/radar.js`, `src/main.js`, `src/demo-pano.js`, `src/demo-places.js`) | Project licence (MIT) | Active |

Never commit private client secrets. Respect public API rate limits and keep OpenStreetMap, Photon, Mapillary, Wikidata, Wikipedia, and Wikimedia Commons attributions visible. Local user feedback (`recognitionExperienceV1`), opt-in regional priority (`walk:userRegion:v1`), and saved discovery snapshots (`savedVisualDiscoveriesV2` / `walk_explorer_db`) stay exclusively in the visitor's browser.
