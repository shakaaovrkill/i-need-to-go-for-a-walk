# Handoff

## Done (31 Dec 2026 — AI Initialisation, PWA Performance, Logos, Consent Geolocation & Responsive Polish)

### 1. Staged AI Model Registry & Persistent Cache (`src/model-registry.js`, `src/paddle-ocr.js`, `src/vlm-engine.js`)
- Implemented sequential staged initialization (`appInit` → `primaryOcr` **Core Ready** → hardware-gated `qwenInit` / `warmup`) with single-flight `inFlight` promise deduplication so rapid retries/taps never spawn duplicate downloads.
- Pinned `Qwen3-VL-2B-Instruct-ONNX` to revision `5dc9194ba42fa62c2f1440d98a71f7cd5280afe2` (**~1.38 GB q4f16** across 13 ONNX/tokenizer/processor shards) and separated weight caching (`walk-explorer-models-v1`) from WebGPU/WASM runtime session allocation via `planQwenExecutionStrategy()`.
- Integrated honest byte/file/timing telemetry (`PaddleOCR PP-OCRv6_small` downloaded, verified `2/2` and warmed up in **~708–898 ms**; `34.3 MB` total across 7 cached model manifest/file entries verified in Settings).
- Fixed a native `fetch` `Illegal invocation` bug (`(...args) => fetchFn(...args)`), offline-guard error handling, and forked `Promise.finally` rejection leak found during live browser testing.

### 2. SP-Flow-Inspired Installable PWA & IndexedDB (`manifest.json`, `service-worker.js`, `offline.html`, `src/sw-policy.js`, `src/idb-store.js`, `src/pwa.js`)
- Generated SVG + 4 real binary PNG icons (`icons/icon-192.png`, `icon-512.png`, `icon-maskable-512.png`, `apple-touch-icon-180.png`) served with `HTTP 200`.
- Implemented multi-cache Service Worker (`walk-explorer-shell-v1`, `walk-explorer-models-v1`, `walk-explorer-media-v1`) with network-first HTML + `offline.html` fallback, SWR static shell, token/API bypass, update-available banner, offline status pill, and iOS Add-to-Home-Screen modal.
- Added `walk_explorer_db` IndexedDB (`StructuredIdbStore`) with 8 object stores protecting `savedDiscoveries` and `learningExperience` whenever `Clear AI model cache (keeps saves)` is triggered.

### 3. Verified Business Logo Pipeline (`src/business-intel.js`, `src/research-panel.js`, `src/main.js`)
- Built `resolveBusinessLogoCandidates()` and `buildVerifiedLogoNode()` chaining `Wikidata P154` → official Google/DuckDuckGo/origin favicons → clean category SVG icons across Research Panel, discovery toast, Nearby Places, and Search results.

### 4. Explicit Browser Geolocation Consent & Local Search Priority (`src/location-service.js`, `src/places.js`)
- Added `#geo-consent-modal` explaining why area priority improves local search results; zero automatic geolocation prompts on launch (verified `geoBeforeAllow === 0`, `geoAfterAllow === 1`).
- Reverse-geocodes approved coordinates via Photon (`Near Kampala, Uganda`) and boosts local branch matches via `rankSearchCandidates()` while yielding to explicit distant cities (`KFC Tokyo`).

### 5. Redesigned Loader, Formal `--z-*` Layers & Responsive Layout (`index.html`, `src/style.css`)
- Redesigned atmospheric `#launch` with live percentage, 4-stage list, tier badge (`Core Ready` / `Advanced Ready`), and lightweight bypass button.
- Established formal `--z-*` CSS hierarchy including `.hud-controls-anchor:has(.drawer:not([hidden]))` above `--z-research` so drawers never open behind an active Research Panel.
- Added collapsible minimap toggle (`Hide`/`Show`), expandable Research Panel mobile bottom sheet (`Half`/`Full`/`Minimise`/`Close`), `>= 44 px` mobile controls, and fixed bottom/top banner overlaps caught in tablet/phone screenshots.

## Verified in this environment
- **Automated unit & benchmark suite (`npm test`)**: **97/97** passing (`1465 ms`), including 9 new suites in `tests/pwa-models-ux.test.js` (`SW` policy, cache validation, shard progress aggregation, Qwen strategy, `ModelRegistry` deduplication/reload/safe-clear, logo fallback, geolocation consent state, regional `KFC` vs `KFC Tokyo` ranking).
- **Syntax lint (`npm run lint` / `lint_applet`)**: Passed across all **37** JS files (`server.js`, `service-worker.js`, all `/src/*.js`).
- **Build check (`compile_applet`)**: Succeeded cleanly.
- **Live Headless Chromium (`playwright-cli`) on `http://localhost:3000`**:
  - Boot & PWA checks: `manifest.json`, 4 PNG icons, `offline.html` all `HTTP 200`; active Service Worker controller & `walk_explorer_db` verified.
  - Geolocation consent & clear-cache persistence: verified `geoBeforeAllow: 0`, `geoAfterAllow: 1` (`Near Kampala, Uganda`), cached `34.3 MB (7 files)` persisted across reload cleanly, cleared to `0 B (0 files)` cleanly without breaking offline demo or removing saves.
  - Offline mode (`setOffline(true)` reload on `/?demo=1`): `#net-status-pill` (`"Offline mode"`) appeared with **`errors: []`** (zero pageerrors / console errors).
  - Multi-viewport inspection: verified **`1440×900`**, **`768×1024`** (`scrollW: 768`, `toastRadarOverlap: false`), **`430×932`** (`scrollW: 430`, `minTapHeights: [44..44]`, collapsible minimap `["Hide","Show"]`), **`375×812`** (`ResearchPanel` sheet `half: 438px` / `full: 715px`), and **`320×568`** (`scrollW: 320`, zero horizontal overflow).

- **MapillaryJS CDN Timeout & SW Bypass Fix (`src/config.js`, `src/main.js`, `src/navigation.js`, `src/explorer.js`, `src/imagery.js`, `service-worker.js`, `src/sw-policy.js`)**:
  - Disabled speculative MapillaryJS `CacheComponent` flooding (`cache: false`), added backup start-viewpoint fallback + single transient retry on `moveToViewpoint()`, added `NETWORK_TIMEOUT` classification, and bypassed signed `fbcdn.net`/`oh`/`oe` URLs in Service Worker `fetch` (while purging stale `fbcdn.net` entries from `walk-explorer-media-v1` on activate).
  - Verified live in headless Chromium across both **Times Square, NYC** (`NE · 056°`) and **Serena Hotel, Kampala** (`SE · 136°`) with `fbcdnCachedCount: 0` and **`errors: []`**.

## Not yet verified / requires real hardware
- **Real WebGPU GPU inference (`Qwen3-VL-2B-Instruct-ONNX`) & iOS/Android physical install prompt**: Headless Chromium runs CPU SwiftShader (`WebGPU` unavailable), so `qwen3vl` cleanly defers as designed; actual ~1.38 GB Qwen3-VL GPU inference throughput and native mobile browser home-screen installation must be benchmarked on real GPU desktop/mobile devices.

## Next
1. Benchmark `Cache Qwen3-VL-2B weights (~1.38 GB)` and WebGPU inference on a physical WebGPU laptop/desktop.
2. Push verified workspace changes from Google AI Studio to GitHub (`gh-pages` / `main` root).
