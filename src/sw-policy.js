// Pure Service Worker cache routing & validation rules (unit-testable in Node).
// Keeps Service Worker URL classification, token exclusion, opaque/partial response rejection,
// and versioned cache cleanup deterministic and verifiable.

export const SW_CACHE_VERSION = 'v1';
export const SHELL_CACHE_NAME = `walk-explorer-shell-${SW_CACHE_VERSION}`;
export const MODEL_CACHE_NAME = `walk-explorer-models-${SW_CACHE_VERSION}`;
export const MEDIA_CACHE_NAME = `walk-explorer-media-${SW_CACHE_VERSION}`;
export const RUNTIME_CACHE_NAME = `walk-explorer-runtime-${SW_CACHE_VERSION}`;
export const MAX_MEDIA_CACHE_ENTRIES = 120;

export const APP_CACHE_PREFIX = 'walk-explorer-';

/**
 * Determine cache tier and fetch strategy for a GET request URL.
 * Returns:
 *   - 'network-only': tokens, auth, live dynamic APIs, range requests
 *   - 'app-code': same-origin .js / .mjs / .css (network-first no-cache + offline fallback)
 *   - 'navigation': HTML page navigation (network-first + cached index/offline fallback)
 *   - 'model-immutable': versioned AI model shards, WASM, PaddleOCR tarballs, Transformers ONNX weights (cache-first)
 *   - 'media-bounded': Mapillary imagery tiles & Wikimedia Commons photos (bounded cache-first)
 *   - 'static-swr': same-origin manifest, icons, html, fonts (stale-while-revalidate)
 *   - 'passthrough': third-party dynamic endpoints not meant for long-lived caching
 */
export function classifyFetchRequest({
  urlString,
  method = 'GET',
  mode = 'cors',
  hasRangeHeader = false,
  swOrigin = '',
  basePath = '/',
} = {}) {
  if (String(method).toUpperCase() !== 'GET') return { strategy: 'network-only', cacheName: null };
  if (hasRangeHeader) return { strategy: 'network-only', cacheName: null };

  let url;
  try {
    url = new URL(urlString);
  } catch {
    return { strategy: 'network-only', cacheName: null };
  }

  // Never cache short-lived tokens, auth endpoints, or signed private requests.
  const lowerHref = url.href.toLowerCase();
  if (
    url.searchParams.has('access_token')
    || url.searchParams.has('token')
    || lowerHref.includes('/oauth')
    || lowerHref.includes('/auth/')
    || url.hostname === 'graph.mapillary.com'
  ) {
    return { strategy: 'network-only', cacheName: null };
  }

  // Never cache dynamic geocoding, Overpass, Wikidata, Wikipedia API lookups in SW
  // (those already use structured TTL memory/IDB caches inside places.js/research-engine.js).
  if (
    url.hostname === 'photon.komoot.io'
    || url.hostname === 'nominatim.openstreetmap.org'
    || url.hostname.includes('overpass')
    || url.pathname.endsWith('/api.php')
  ) {
    return { strategy: 'network-only', cacheName: null };
  }

  // Immutable AI Model assets (Qwen3-VL, Florence-2, PaddleOCR PP-OCRv6, ONNX Runtime WASM).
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

  // MapillaryJS streams signed ephemeral imagery/meshes from fbcdn.net via XHR
  // with tight 15s timeouts; never intercept or cache expiring signed CDN URLs in SW.
  const isEphemeralMapillaryCdn = url.hostname.includes('fbcdn.net')
    || url.hostname.includes('mapillary-images')
    || url.searchParams.has('oh')
    || url.searchParams.has('oe')
    || url.searchParams.has('_nc_oc');
  if (isEphemeralMapillaryCdn) {
    return { strategy: 'network-only', cacheName: null };
  }

  // Bounded static public imagery cache (Wikimedia Commons photos only).
  const isWikimediaImage = url.hostname === 'upload.wikimedia.org'
    || (url.hostname === 'commons.wikimedia.org' && url.pathname.includes('Special:FilePath'));
  if (isWikimediaImage) {
    return { strategy: 'media-bounded', cacheName: MEDIA_CACHE_NAME };
  }

  const sameOrigin = swOrigin && url.origin === swOrigin && url.pathname.startsWith(basePath);

  if (mode === 'navigate' && (!swOrigin || url.origin === swOrigin)) {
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

/** Validate whether a fetch Response is safe to store in a persistent cache. */
export function isCacheableResponse(response, { allowPartial = false, verifyExactContentLength = false, actualByteLength = null } = {}) {
  if (!response) return false;
  if (response.type === 'opaque' || response.type === 'opaqueredirect') return false;
  if (!response.ok) return false;
  if (!allowPartial && response.status === 206) return false;
  if (verifyExactContentLength) {
    const cl = Number(response.headers?.get?.('content-length'));
    if (Number.isFinite(cl) && cl > 0 && Number.isFinite(actualByteLength) && actualByteLength !== cl) {
      return false;
    }
  }
  return true;
}

/**
 * Determine which old caches should be removed on SW activate.
 * Strictly preserves active shell, active model cache, active media cache,
 * transformers-cache, and any user caches outside `walk-explorer-`.
 */
export function getObsoleteCacheKeys(allKeys = [], activeKeys = [SHELL_CACHE_NAME, MODEL_CACHE_NAME, MEDIA_CACHE_NAME, RUNTIME_CACHE_NAME]) {
  const active = new Set(activeKeys);
  return (allKeys ?? []).filter((key) => key.startsWith(APP_CACHE_PREFIX) && !active.has(key));
}
