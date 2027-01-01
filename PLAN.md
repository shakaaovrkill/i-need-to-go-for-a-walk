# Plan
Status legend: `[x]` done & verified in Node/browser, `[~]` implemented / requires real WebGPU hardware or physical mobile device verification, `[ ]` planned.

## Phases 1–7 (Foundation, Bounded Zones, Discovery, Research Panel, Visual Intelligence v5)
- [x] Phases 1–7 completed and preserved (Times Square + Offline Demo Avenue, circular `ExplorationZone`, Photon + Nominatim search, Overpass SWR mirrors, floating discovery tags, clean Selection Mode, `image-pipeline.js`, `PaddleOCR PP-OCRv6` + `Tesseract.js@5`, 3-identity Vehicle Engine, `ResearchPanel` + Deep Dig, `SavedDiscoveriesStore`, `LearningStore`).

## Phase 8: Staged AI Registry, Installable PWA, Verified Logos & Responsive UX
- [x] 8.1 Installable PWA shell & multi-layer caching (`manifest.json`, SVG/PNG icons, `service-worker.js`, `offline.html`, `src/sw-policy.js`, `src/idb-store.js` with 8 IndexedDB stores, `src/pwa.js`).
- [x] 8.2 Sequential staged AI registry & telemetry (`src/model-registry.js`): single-flight deduplication, pinned `Qwen3-VL-2B-Instruct-ONNX` (`5dc9194ba42fa62c2f1440d98a71f7cd5280afe2`, ~1.38 GB q4f16), weight caching decoupled from GPU/WASM session allocation, non-destructive `Clear AI model cache (keeps saves)`.
- [x] 8.3 Verified multi-tier Business Logo Pipeline (`src/business-intel.js`, `src/research-panel.js`): `Wikidata P154` → official site favicons → category SVG fallback across Research Panel, discovery toast, Nearby Places, and Search.
- [x] 8.4 Explicit Geolocation Consent & Local Search Bias (`src/location-service.js`, `src/places.js`): non-nagging `#geo-consent-modal`, Photon reverse geocoding, local-area prioritization overridden by explicit distant city queries (`KFC` vs `KFC Tokyo`).
- [x] 8.5 Redesigned multi-stage loader, formal `--z-*` CSS stack, collapsible minimap, expandable mobile bottom sheet (`Half`/`Full`), and zero-overlap responsive rules verified at `1440×900`, `768×1024`, `430×932`, `375×812`, `320×568` + offline reload (`97/97` tests passing, 0 JS errors).
- [~] 8.6 Real WebGPU Qwen3-VL-2B (~1.38 GB) download/inference & iOS/Android standalone installation check on physical devices (headless Chromium runs CPU SwiftShader without WebGPU).

## Phase 9: Future Polish
- [ ] 9.1 Multi-language on-demand OCR pack selector (French/Swahili/Spanish).
- [ ] 9.2 Sync verified Google AI Studio workspace back to GitHub.
