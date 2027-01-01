import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveBusinessLogoCandidates } from '../src/business-intel.js';
import { StructuredIdbStore } from '../src/idb-store.js';
import { LocationPermissionService } from '../src/location-service.js';
import {
  MODEL_SPECS,
  ModelRegistry,
  ModelState,
  QWEN_PINNED_REVISION,
  aggregateFileProgress,
  planQwenExecutionStrategy,
} from '../src/model-registry.js';
import { parseLocationQuery, rankSearchCandidates } from '../src/places.js';
import {
  MEDIA_CACHE_NAME,
  MODEL_CACHE_NAME,
  SHELL_CACHE_NAME,
  classifyFetchRequest,
  getObsoleteCacheKeys,
  isCacheableResponse,
} from '../src/sw-policy.js';

function makeMockCacheStorage() {
  const buckets = new Map();
  return {
    buckets,
    async open(name) {
      if (!buckets.has(name)) buckets.set(name, new Map());
      const store = buckets.get(name);
      return {
        async match(reqOrUrl) {
          const k = typeof reqOrUrl === 'string' ? reqOrUrl : reqOrUrl.url;
          return store.get(k)?.clone?.() || store.get(k) || undefined;
        },
        async put(reqOrUrl, response) {
          const k = typeof reqOrUrl === 'string' ? reqOrUrl : reqOrUrl.url;
          store.set(k, response);
        },
      };
    },
    async delete(name) {
      return buckets.delete(name);
    },
  };
}

test('Service Worker policy routes app shell, models, media, and excludes tokens & dynamic APIs', () => {
  const swOrigin = 'https://example.github.io';
  const basePath = '/i-need-to-go-for-a-walk/';

  assert.equal(
    classifyFetchRequest({ urlString: 'https://graph.mapillary.com/images?access_token=MLY|secret', swOrigin, basePath }).strategy,
    'network-only',
  );
  assert.equal(
    classifyFetchRequest({ urlString: 'https://photon.komoot.io/api/?q=KFC', swOrigin, basePath }).strategy,
    'network-only',
  );
  assert.equal(
    classifyFetchRequest({
      urlString: `https://huggingface.co/onnx-community/Qwen3-VL-2B-Instruct-ONNX/resolve/${QWEN_PINNED_REVISION}/onnx/decoder_model_merged_q4f16.onnx_data`,
      hasRangeHeader: true,
      swOrigin,
      basePath,
    }).strategy,
    'network-only',
  );
  assert.deepEqual(
    classifyFetchRequest({
      urlString: `https://huggingface.co/onnx-community/Qwen3-VL-2B-Instruct-ONNX/resolve/${QWEN_PINNED_REVISION}/onnx/decoder_model_merged_q4f16.onnx_data`,
      swOrigin,
      basePath,
    }),
    { strategy: 'model-immutable', cacheName: MODEL_CACHE_NAME },
  );
  assert.deepEqual(
    classifyFetchRequest({
      urlString: 'https://paddle-model-ecology.bj.bcebos.com/paddlex/official_inference_model/paddle3.0.0/PP-OCRv6_small_rec_onnx_infer.tar',
      swOrigin,
      basePath,
    }),
    { strategy: 'model-immutable', cacheName: MODEL_CACHE_NAME },
  );
  assert.equal(
    classifyFetchRequest({
      urlString: 'https://scontent.febb3-1.fna.fbcdn.net/m1/v/t6/AQPcTs7.jpg?oh=00_AQZ&oe=6B5E5426',
      swOrigin,
      basePath,
    }).strategy,
    'network-only',
  );
  assert.deepEqual(
    classifyFetchRequest({
      urlString: 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/b/Serena_Kampala.jpg/640px-Serena_Kampala.jpg',
      swOrigin,
      basePath,
    }),
    { strategy: 'media-bounded', cacheName: MEDIA_CACHE_NAME },
  );
  assert.deepEqual(
    classifyFetchRequest({
      urlString: `${swOrigin}${basePath}src/main.js`,
      swOrigin,
      basePath,
    }),
    { strategy: 'app-code', cacheName: SHELL_CACHE_NAME },
  );
  assert.deepEqual(
    classifyFetchRequest({
      urlString: `${swOrigin}${basePath}`,
      mode: 'navigate',
      swOrigin,
      basePath,
    }),
    { strategy: 'navigation', cacheName: SHELL_CACHE_NAME },
  );
});

test('isCacheableResponse rejects opaque, partial 206, errors, and truncated bodies', () => {
  assert.equal(isCacheableResponse({ type: 'opaque', ok: false, status: 0 }), false);
  assert.equal(isCacheableResponse({ type: 'cors', ok: true, status: 206 }), false);
  assert.equal(isCacheableResponse({ type: 'cors', ok: false, status: 503 }), false);
  assert.equal(
    isCacheableResponse(
      { type: 'cors', ok: true, status: 200, headers: new Headers({ 'content-length': '1000' }) },
      { verifyExactContentLength: true, actualByteLength: 500 },
    ),
    false,
  );
  assert.equal(
    isCacheableResponse(
      { type: 'cors', ok: true, status: 200, headers: new Headers({ 'content-length': '1000' }) },
      { verifyExactContentLength: true, actualByteLength: 1000 },
    ),
    true,
  );
});

test('getObsoleteCacheKeys deletes old shell caches without ever touching AI models or media caches', () => {
  const keys = [
    'walk-explorer-shell-v0',
    SHELL_CACHE_NAME,
    MODEL_CACHE_NAME,
    MEDIA_CACHE_NAME,
    'transformers-cache',
  ];
  assert.deepEqual(getObsoleteCacheKeys(keys), ['walk-explorer-shell-v0']);
});

test('aggregateFileProgress computes accurate multi-shard byte totals and percentages', () => {
  const m = new Map([
    ['config.json', { loadedBytes: 2000, totalBytes: 2000, completed: true }],
    ['decoder.onnx_data', { loadedBytes: 500_000_000, totalBytes: 1_000_000_000, completed: false }],
  ]);
  const agg = aggregateFileProgress(m);
  assert.equal(agg.loadedBytes, 500_002_000);
  assert.equal(agg.totalBytes, 1_000_002_000);
  assert.equal(agg.completedFiles, 1);
  assert.equal(agg.totalFiles, 2);
  assert.equal(agg.percent, 50);
});

test('planQwenExecutionStrategy separates lightweight/non-WebGPU deferral, quota check, cache-only, and full WebGPU', () => {
  assert.equal(planQwenExecutionStrategy({ hasWebGpu: false, memoryGb: 8 }).action, 'defer-lightweight');
  assert.equal(planQwenExecutionStrategy({ hasWebGpu: true, memoryGb: 8 }).action, 'full-webgpu');
  assert.equal(planQwenExecutionStrategy({ hasWebGpu: false, memoryGb: 8 }, { mode: 'cache-only' }).action, 'cache-only');
  assert.equal(
    planQwenExecutionStrategy({ hasWebGpu: true, memoryGb: 8 }, { storageAvailableBytes: 200_000_000 }).action,
    'skip-quota',
  );
});

test('ModelRegistry deduplicates concurrent downloads, hits cache on reload, and preserves saved discoveries on clear', async () => {
  const cachesMock = makeMockCacheStorage();
  const idb = new StructuredIdbStore({ idbFactory: false });
  await idb.put('savedDiscoveries', { id: 'saved-1', title: 'Bank of Uganda' });

  let fetchCalls = 0;
  const fetchFn = async (url) => {
    fetchCalls += 1;
    const payload = new TextEncoder().encode(`mock-bytes:${url}`);
    return new Response(payload, {
      status: 200,
      headers: { 'content-length': String(payload.byteLength) },
    });
  };

  const reg = new ModelRegistry({ cacheStorage: cachesMock, fetchFn, store: idb });
  const expectedFiles = MODEL_SPECS['paddleocr-tiny'].files.length;

  // Concurrent calls share single-flight promise
  const [a, b] = await Promise.all([
    reg.ensureModelFilesCached('paddleocr-tiny'),
    reg.ensureModelFilesCached('paddleocr-tiny'),
  ]);
  assert.equal(a.hitCount, expectedFiles);
  assert.equal(b.hitCount, expectedFiles);
  assert.equal(fetchCalls, expectedFiles);

  // Subsequent reload uses Cache Storage with zero network fetches!
  const reg2 = new ModelRegistry({ cacheStorage: cachesMock, fetchFn, store: idb });
  const c = await reg2.ensureModelFilesCached('paddleocr-tiny');
  assert.equal(c.cacheHits, expectedFiles);
  assert.equal(c.cacheMisses, 0);
  assert.equal(fetchCalls, expectedFiles);

  // Clearing AI model cache must NOT wipe saved user discoveries!
  await reg2.clearModelCaches();
  const savedAfter = await idb.get('savedDiscoveries', 'saved-1');
  assert.equal(savedAfter?.title, 'Bank of Uganda');
  assert.equal(reg2.entries.get('paddleocr-tiny').state, ModelState.IDLE);
});

test('resolveBusinessLogoCandidates prioritizes Wikidata logo, official favicons, and rejects unsafe schemes', () => {
  const kfcCandidates = resolveBusinessLogoCandidates({
    name: 'KFC Kampala Road',
    website: 'https://kfc.ug',
    wikidataLogoUrl: 'https://commons.wikimedia.org/wiki/Special:FilePath/KFC_logo.svg?width=240',
  });
  assert.equal(kfcCandidates[0].includes('Wikimedia') || kfcCandidates[0].includes('commons.wikimedia.org'), true);
  assert.equal(kfcCandidates.some((u) => u.includes('google.com/s2/favicons') && u.includes('kfc.ug')), true);
  assert.equal(kfcCandidates.some((u) => u.includes('duckduckgo.com') && u.includes('kfc.ug')), true);

  const unsafeFiltered = resolveBusinessLogoCandidates({
    name: 'Unknown Shop',
    website: 'javascript:alert(1)',
    wikidataLogoUrl: 'data:text/html,<script>',
  });
  assert.equal(unsafeFiltered.length, 0);
});

test('LocationPermissionService handles explicit permission, approximate region lookup, and non-nagging denial', async () => {
  const navGranted = {
    geolocation: {
      getCurrentPosition(ok) {
        ok({ coords: { latitude: 0.3136, longitude: 32.5811 } });
      },
    },
  };
  const fetchMock = async () => new Response(JSON.stringify({
    features: [{ properties: { city: 'Kampala', country: 'Uganda', countrycode: 'UG' } }],
  }), { status: 200 });

  const locOk = new LocationPermissionService({ nav: navGranted, fetchFn: fetchMock });
  const res = await locOk.requestCurrentLocation();
  assert.equal(res.ok, true);
  assert.equal(res.region.city, 'Kampala');
  assert.equal(res.region.country, 'Uganda');

  const navDenied = {
    geolocation: {
      getCurrentPosition(_ok, errCb) {
        errCb({ code: 1, message: 'User denied Geolocation' });
      },
    },
  };
  const locDenied = new LocationPermissionService({ nav: navDenied, fetchFn: fetchMock });
  const deniedRes = await locDenied.requestCurrentLocation();
  assert.equal(deniedRes.ok, false);
  assert.equal(deniedRes.state, 'denied');
});

test('rankSearchCandidates boosts local region results (KFC in Uganda) and respects explicit distant overrides (KFC Tokyo)', () => {
  const items = [
    { id: 'us', shortName: 'KFC', subtitle: 'Louisville, United States', country: 'United States', osmValue: 'fast_food', lat: 38.25, lng: -85.75 },
    { id: 'ug', shortName: 'KFC', subtitle: 'Kampala, Uganda', country: 'Uganda', osmValue: 'fast_food', lat: 0.3136, lng: 32.5811 },
    { id: 'jp', shortName: 'KFC', subtitle: 'Shibuya, Tokyo, Japan', country: 'Japan', osmValue: 'fast_food', lat: 35.659, lng: 139.701 },
  ];
  const ugandaRegion = { city: 'Kampala', country: 'Uganda', lat: 0.3136, lng: 32.5811 };

  const localRanked = rankSearchCandidates(items, parseLocationQuery('KFC'), null, ugandaRegion);
  assert.equal(localRanked[0].id, 'ug');

  const globalOverride = rankSearchCandidates(items, parseLocationQuery('KFC Tokyo'), null, ugandaRegion);
  assert.equal(globalOverride[0].id, 'jp');
});
