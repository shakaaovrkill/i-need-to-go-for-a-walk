// SP-Flow-inspired Service Worker for I Need To Go For A Walk.
// Derived from relative BASE (`new URL("./", self.location.href)`) so it works on both
// root localhost:3000 AND GitHub Pages project subpaths (/i-need-to-go-for-a-walk/).
// Separates App Shell, Persistent AI Model Weights, and Bounded Media Caches so
// updating the app shell NEVER wipes downloaded AI models or IndexedDB discoveries.

const BASE = new URL('./', self.location.href).href;
const INDEX_URL = new URL('index.html', BASE).href;
const OFFLINE_URL = new URL('offline.html', BASE).href;

const SHELL_CACHE_NAME = 'walk-explorer-shell-v1';
const MODEL_CACHE_NAME = 'walk-explorer-models-v1';
const MEDIA_CACHE_NAME = 'walk-explorer-media-v1';
const RUNTIME_CACHE_NAME = 'walk-explorer-runtime-v1';
const MAX_MEDIA_CACHE_ENTRIES = 120;

const PRECACHE_PATHS = [
  './',
  'index.html',
  'offline.html',
  'manifest.json',
  'favicon.ico',
  'icons/icon.svg',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
  'icons/apple-touch-icon-180.png',
  'src/style.css',
  'src/config.js',
  'src/main.js',
  'src/pwa.js',
  'src/idb-store.js',
  'src/model-registry.js',
  'src/startup.js',
  'src/geo.js',
  'src/exploration-zone.js',
  'src/places.js',
  'src/search-intel.js',
  'src/location-service.js',
  'src/discovery.js',
  'src/imagery.js',
  'src/navigation.js',
  'src/explorer.js',
  'src/radar.js',
  'src/quality.js',
  'src/context-graph.js',
  'src/image-pipeline.js',
  'src/paddle-ocr.js',
  'src/vlm-engine.js',
  'src/ai-orchestrator.js',
  'src/vehicle-engine.js',
  'src/learning-store.js',
  'src/selection.js',
  'src/ocr.js',
  'src/detections.js',
  'src/business-intel.js',
  'src/saved-discoveries.js',
  'src/research-engine.js',
  'src/research-panel.js',
  'src/demo-pano.js',
  'src/demo-provider.js',
  'src/demo-places.js',
  'src/sw-policy.js',
];

const PRECACHE_URLS = PRECACHE_PATHS.map((p) => new URL(p, BASE).href);

function isCacheableSafe(response) {
  return Boolean(response && response.ok && response.status !== 206 && response.type !== 'opaque' && response.type !== 'opaqueredirect');
}

function classifyRequest(request) {
  if (request.method !== 'GET') return { strategy: 'network-only', cacheName: null };
  if (request.headers?.has('range')) return { strategy: 'network-only', cacheName: null };

  const url = new URL(request.url);
  const lower = url.href.toLowerCase();
  if (
    url.searchParams.has('access_token')
    || url.searchParams.has('token')
    || lower.includes('/oauth')
    || lower.includes('/auth/')
    || url.hostname === 'graph.mapillary.com'
    || url.hostname === 'photon.komoot.io'
    || url.hostname === 'nominatim.openstreetmap.org'
    || url.hostname.includes('overpass')
    || url.pathname.endsWith('/api.php')
  ) {
    return { strategy: 'network-only', cacheName: null };
  }

  const isModelHost = (
    url.hostname === 'huggingface.co'
    || url.hostname.endsWith('.hf.co')
    || url.hostname === 'cdn-lfs.huggingface.co'
    || url.hostname === 'cdn-lfs-us-1.huggingface.co'
    || url.hostname === 'paddle-model-ecology.bj.bcebos.com'
  );
  const isModelBinary = /\.(?:onnx|onnx_data|tar|wasm|bin|safetensors|model)(?:\?.*)?$/i.test(url.pathname)
    || (isModelHost && /\/(?:resolve|tree)\//i.test(url.pathname));
  const isPinnedRuntimeLib = url.hostname === 'cdn.jsdelivr.net' && (
    url.pathname.includes('@huggingface/transformers@')
    || url.pathname.includes('@paddleocr/paddleocr-js@')
    || url.pathname.includes('onnxruntime-web@')
    || url.pathname.includes('mapillary-js@4.1.2')
    || url.pathname.includes('tesseract.js@')
    || url.pathname.includes('jsqr@')
  );
  if (isModelHost || isModelBinary || isPinnedRuntimeLib) {
    return { strategy: 'model-immutable', cacheName: MODEL_CACHE_NAME };
  }

  if (
    url.hostname.includes('fbcdn.net')
    || url.hostname.includes('mapillary-images')
    || url.searchParams.has('oh')
    || url.searchParams.has('oe')
    || url.searchParams.has('_nc_oc')
  ) {
    return { strategy: 'network-only', cacheName: null };
  }

  const isWikimediaImage = url.hostname === 'upload.wikimedia.org'
    || (url.hostname === 'commons.wikimedia.org' && url.pathname.includes('Special:FilePath'));
  if (isWikimediaImage) {
    return { strategy: 'media-bounded', cacheName: MEDIA_CACHE_NAME };
  }

  const basePath = new URL(BASE).pathname;
  const sameOrigin = url.origin === self.location.origin && url.pathname.startsWith(basePath);

  if (request.mode === 'navigate' && url.origin === self.location.origin) {
    return { strategy: 'navigation', cacheName: SHELL_CACHE_NAME };
  }
  if (sameOrigin && /\.(?:js|mjs|css)$/i.test(url.pathname)) {
    return { strategy: 'app-code', cacheName: SHELL_CACHE_NAME };
  }
  if (sameOrigin) {
    return { strategy: 'static-swr', cacheName: SHELL_CACHE_NAME };
  }
  return { strategy: 'passthrough', cacheName: null };
}

async function putBoundedMedia(cache, request, response) {
  try {
    await cache.put(request, response);
    const keys = await cache.keys();
    if (keys.length > MAX_MEDIA_CACHE_ENTRIES) {
      const overflow = keys.length - MAX_MEDIA_CACHE_ENTRIES;
      for (let i = 0; i < overflow; i += 1) {
        await cache.delete(keys[i]);
      }
    }
  } catch {
    // Ignore quota failures cleanly.
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE_NAME);
    // SP-Flow pattern: missing optional resource must not block offline installation.
    await Promise.allSettled(PRECACHE_URLS.map((u) => cache.add(u)));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    const keep = new Set([SHELL_CACHE_NAME, MODEL_CACHE_NAME, MEDIA_CACHE_NAME, RUNTIME_CACHE_NAME]);
    await Promise.all(
      keys
        .filter((k) => k.startsWith('walk-explorer-') && !keep.has(k))
        .map((k) => caches.delete(k)),
    );
    const mediaCache = await caches.open(MEDIA_CACHE_NAME).catch(() => null);
    if (mediaCache) {
      const entries = await mediaCache.keys().catch(() => []);
      await Promise.all(
        entries
          .filter((req) => req.url.includes('fbcdn.net') || req.url.includes('mapillary-images'))
          .map((req) => mediaCache.delete(req)),
      );
    }
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const route = classifyRequest(request);
  if (route.strategy === 'network-only' || route.strategy === 'passthrough') return;

  if (route.strategy === 'model-immutable') {
    event.respondWith((async () => {
      const cache = await caches.open(MODEL_CACHE_NAME).catch(() => null);
      if (cache) {
        const cached = await cache.match(request, { ignoreVary: true }).catch(() => null);
        if (cached) return cached;
      }
      const response = await fetch(request);
      if (cache && isCacheableSafe(response)) {
        const clone = response.clone();
        event.waitUntil(cache.put(request, clone).catch(() => {}));
      }
      return response;
    })());
    return;
  }

  if (route.strategy === 'media-bounded') {
    let mediaWrite = Promise.resolve();
    const responsePromise = (async () => {
      const cache = await caches.open(MEDIA_CACHE_NAME).catch(() => null);
      if (cache) {
        const cached = await cache.match(request).catch(() => null);
        if (cached) return cached;
      }
      const response = await fetch(request);
      if (cache && isCacheableSafe(response)) {
        mediaWrite = putBoundedMedia(cache, request, response.clone());
      }
      return response;
    })();
    event.respondWith(responsePromise);
    event.waitUntil(responsePromise.then(() => mediaWrite).catch(() => {}));
    return;
  }

  if (route.strategy === 'app-code') {
    event.respondWith((async () => {
      const cache = await caches.open(SHELL_CACHE_NAME);
      try {
        const response = await fetch(request, { cache: 'no-cache' });
        if (isCacheableSafe(response)) {
          cache.put(request, response.clone()).catch(() => {});
        }
        return response;
      } catch {
        return (await cache.match(request)) || Response.error();
      }
    })());
    return;
  }

  if (route.strategy === 'navigation') {
    event.respondWith((async () => {
      const cache = await caches.open(SHELL_CACHE_NAME);
      try {
        const response = await fetch(request);
        if (isCacheableSafe(response)) {
          cache.put(request, response.clone()).catch(() => {});
        }
        return response;
      } catch {
        return (await cache.match(request))
          || (await cache.match(INDEX_URL))
          || (await cache.match(OFFLINE_URL));
      }
    })());
    return;
  }

  if (route.strategy === 'static-swr') {
    event.respondWith((async () => {
      const cache = await caches.open(SHELL_CACHE_NAME);
      const cached = await cache.match(request);
      if (cached) {
        event.waitUntil(
          fetch(request).then((res) => {
            if (isCacheableSafe(res)) return cache.put(request, res.clone());
            return null;
          }).catch(() => {}),
        );
        return cached;
      }
      try {
        const response = await fetch(request);
        if (isCacheableSafe(response)) {
          cache.put(request, response.clone()).catch(() => {});
        }
        return response;
      } catch {
        return Response.error();
      }
    })());
  }
});
