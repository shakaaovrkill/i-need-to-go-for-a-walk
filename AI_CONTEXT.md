# Rules for every AI working on this app
Read this and `HANDOFF.md` before changing anything.

## Source of Truth
The Google AI Studio workspace is the primary source of truth while updates are prepared for a controlled sync to GitHub. Never overwrite newer Studio files with older GitHub copies.

## Project
A free, open-source installable PWA for **bounded real-world neighbourhood exploration, intelligent geographical interaction, and multi-engine context-aware visual research** through Mapillary panoramic viewpoints, Photon + Nominatim destination search (with opt-in local priority), OpenStreetMap spatial discovery (rotating Overpass mirrors with stale-while-revalidate refresh), camera-aware floating discovery tags, verified multi-tier brand logos, PaddleOCR PP-OCRv6 + Tesseract.js dual-engine OCR, hardware-gated Transformers.js v4 VLMs, a 3-identity vehicle understanding engine, IndexedDB (`walk_explorer_db`) + Cache Storage (`walk-explorer-*`), and Wikidata + Wikipedia verification.

- **NO** 3D characters, **NO** NPC crowds, **NO** simulated walking physics, **NO** bottom navigation arrow bars, **NO** boxy rectangular building outlines.
- **PWA & Zero-Build Compatibility**: Preserve relative `./` URLs (`manifest.json`, `service-worker.js`, `icons/*`) so deployment works identically on `http://localhost:3000` and GitHub Pages subpaths. Never cache API responses with tokens or non-OK/opaque responses in the Service Worker (`src/sw-policy.js`).
- **Sequential AI Model Registry (`src/model-registry.js`)**:
  - Pin exact `Qwen3-VL-2B-Instruct-ONNX` revision (`5dc9194ba42fa62c2f1440d98a71f7cd5280afe2`, ~1.38 GB q4f16 across 13 files).
  - Never trigger parallel competing downloads; deduplicate with single-flight `inFlight` promises, separate weight caching from runtime GPU/WASM session allocation, and never wipe `savedDiscoveries` or `learningExperience` when clearing `walk-explorer-models-v1`.
  - Keep pure fetch wrappers free of bound-`this` traps (`(...args) => fetchFn(...args)`).
- **Privacy & Explicit Consent**:
  - Never call `navigator.geolocation` on startup; only call it after explicit confirmation inside `#geo-consent-modal` (`src/location-service.js`). Never request camera or microphone permissions.
  - Validate public `http:`/`https:` URLs cleanly (`validateExtractedUrl`, `resolveBusinessLogoCandidates`) and render text via `textContent`/`replaceChildren`.
  - Strictly exclude `human--*` and `*license-plate*` / `*licence-plate*` detections.
- **Source-image pipeline & Multi-engine OCR (`src/image-pipeline.js`, `src/paddle-ocr.js`, `src/ocr.js`)**:
  - Always try fetching Mapillary native `thumb_original_url` (with `thumb_2048_url` fallback) for both flat and 360° panoramic selections.
  - Check `isCanvasBlankOrUniform()` before trusting WebGL display crops; pass `{ willReadFrequently: true }` on readback 2D canvases.
  - Keep raw OCR pass names, crop sharpness, and diagnostics inside the collapsed **Developer diagnostics** `<details>` drawer.
- **UI Layering (`src/style.css`)**:
  - Respect `--z-*` CSS custom property hierarchy so open `.drawer` popovers (`--z-search-drawer: 35`) sit above `#research-panel` (`--z-research: 30`), mobile toast/feedback banners never overlap `#radar-card` or top `.hud-location`, and mobile touch controls remain `>= 44 px`.
- **Honest Verification**:
  - Keep pure logic DOM-free so `node --test` remains fast and deterministic, and report real GPU vs CPU SwiftShader constraints honestly.
