// Central AI Model Registry, Sequential Downloader, Persistent Cache Verifier & Telemetry Engine.
//
// Responsibilities:
//   1. Maintain exact pinned model specs & revisions (PaddleOCR PP-OCRv6 + Qwen3-VL-2B-Instruct-ONNX).
//   2. Prevent duplicate concurrent initialization/downloads via single-flight promises.
//   3. Sequence startup carefully:
//        Stage A: App initialization
//        Stage B: Primary OCR initialization + verification + warm-up -> CORE READY
//        Stage C: Qwen3-VL cache inspection / weight caching / session allocation
//        Stage D: Model artifact verification
//        Stage E: Lightweight warm-up inference -> ADVANCED READY
//   4. Aggregate real byte-level download progress across multi-shard ONNX weights.
//   5. Store verified files once in `walk-explorer-models-v1` Cache Storage + `idbStore.modelManifests`
//      without re-downloading on refresh and without wiping saved discoveries on clear.
//   6. Measure honest telemetry: file counts, download sizes/times, cache hits/misses,
//      model init time, backend compile time, first inference ms, subsequent inference ms.

import { idbStore } from './idb-store.js';
import { PADDLE_MODEL_TIERS, selectPaddleModelTier } from './paddle-ocr.js';
import { MODEL_CACHE_NAME, isCacheableResponse } from './sw-policy.js';

export const QWEN_PINNED_REVISION = '5dc9194ba42fa62c2f1440d98a71f7cd5280afe2';
export const QWEN_REPO = 'onnx-community/Qwen3-VL-2B-Instruct-ONNX';

export const MODEL_SPECS = Object.freeze({
  'paddleocr-tiny': {
    id: 'paddleocr-tiny',
    label: 'PaddleOCR PP-OCRv6 Tiny',
    role: 'primary-ocr',
    revision: 'paddle3.0.0',
    approxSizeBytes: 6_627_000,
    files: [
      {
        path: 'PP-OCRv6_tiny_det_onnx_infer.tar',
        url: 'https://paddle-model-ecology.bj.bcebos.com/paddlex/official_inference_model/paddle3.0.0/PP-OCRv6_tiny_det_onnx_infer.tar',
        sizeBytes: 1_877_000,
      },
      {
        path: 'PP-OCRv6_tiny_rec_onnx_infer.tar',
        url: 'https://paddle-model-ecology.bj.bcebos.com/paddlex/official_inference_model/paddle3.0.0/PP-OCRv6_tiny_rec_onnx_infer.tar',
        sizeBytes: 4_750_000,
      },
    ],
  },
  'paddleocr-small': {
    id: 'paddleocr-small',
    label: 'PaddleOCR PP-OCRv6 Small',
    role: 'primary-ocr',
    revision: 'paddle3.0.0',
    approxSizeBytes: 32_726_000,
    files: [
      {
        path: 'PP-OCRv6_small_det_onnx_infer.tar',
        url: 'https://paddle-model-ecology.bj.bcebos.com/paddlex/official_inference_model/paddle3.0.0/PP-OCRv6_small_det_onnx_infer.tar',
        sizeBytes: 10_370_000,
      },
      {
        path: 'PP-OCRv6_small_rec_onnx_infer.tar',
        url: 'https://paddle-model-ecology.bj.bcebos.com/paddlex/official_inference_model/paddle3.0.0/PP-OCRv6_small_rec_onnx_infer.tar',
        sizeBytes: 22_356_000,
      },
    ],
  },
  qwen3vl: {
    id: 'qwen3vl',
    label: 'Qwen3-VL-2B-Instruct (ONNX q4f16)',
    role: 'advanced-vlm',
    repo: QWEN_REPO,
    revision: QWEN_PINNED_REVISION,
    approxSizeBytes: 1_382_342_765,
    files: [
      'config.json',
      'generation_config.json',
      'preprocessor_config.json',
      'processor_config.json',
      'tokenizer_config.json',
      'chat_template.jinja',
      'tokenizer.json',
      'onnx/embed_tokens_q4f16.onnx',
      'onnx/embed_tokens_q4f16.onnx_data',
      'onnx/vision_encoder_q4f16.onnx',
      'onnx/vision_encoder_q4f16.onnx_data',
      'onnx/decoder_model_merged_q4f16.onnx',
      'onnx/decoder_model_merged_q4f16.onnx_data',
    ].map((filePath) => {
      const sizes = {
        'config.json': 1961,
        'generation_config.json': 276,
        'preprocessor_config.json': 336,
        'processor_config.json': 1300,
        'tokenizer_config.json': 6744,
        'chat_template.jinja': 5292,
        'tokenizer.json': 9_117_036,
        'onnx/embed_tokens_q4f16.onnx': 1064,
        'onnx/embed_tokens_q4f16.onnx_data': 179_892_224,
        'onnx/vision_encoder_q4f16.onnx': 393_718,
        'onnx/vision_encoder_q4f16.onnx_data': 196_945_920,
        'onnx/decoder_model_merged_q4f16.onnx': 756_907,
        'onnx/decoder_model_merged_q4f16.onnx_data': 995_102_720,
      };
      return {
        path: filePath,
        url: `https://huggingface.co/${QWEN_REPO}/resolve/${QWEN_PINNED_REVISION}/${filePath}`,
        legacyMainUrl: `https://huggingface.co/${QWEN_REPO}/resolve/main/${filePath}`,
        sizeBytes: sizes[filePath] ?? 0,
      };
    }),
  },
});

export const ModelState = Object.freeze({
  IDLE: 'idle',
  QUEUED: 'queued',
  CHECKING_CACHE: 'checking-cache',
  RESTORING: 'restoring',
  DOWNLOADING: 'downloading',
  VERIFYING: 'verifying',
  INITIALIZING: 'initializing-runtime',
  COMPILING: 'compiling-backend',
  WARMING_UP: 'warming-up',
  CACHED_ONLY: 'cached-only',
  READY: 'ready',
  DEFERRED: 'deferred',
  ERROR: 'error',
});

export function formatBytes(bytes = 0) {
  const b = Number(bytes) || 0;
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  if (b < 1024 * 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(1)} MB`;
  return `${(b / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

/** Pure helper: aggregate per-file byte progress cleanly across multi-shard downloads. */
export function aggregateFileProgress(fileMap = new Map()) {
  let loadedBytes = 0;
  let totalBytes = 0;
  let completedFiles = 0;
  let totalFiles = 0;

  for (const item of fileMap.values()) {
    totalFiles += 1;
    const total = Math.max(0, Number(item.totalBytes) || 0);
    const loaded = Math.max(0, Math.min(total || Infinity, Number(item.loadedBytes) || 0));
    totalBytes += total;
    loadedBytes += loaded;
    if (item.completed) completedFiles += 1;
  }

  const percent = totalBytes > 0
    ? Math.max(0, Math.min(100, Math.round((loadedBytes / totalBytes) * 100)))
    : (totalFiles > 0 ? Math.round((completedFiles / totalFiles) * 100) : 0);

  return { loadedBytes, totalBytes, completedFiles, totalFiles, percent };
}

/**
 * Pure helper: decide safe Qwen execution strategy based on real hardware & storage budget.
 * Strictly separates weight download/caching from full runtime GPU/WASM instantiation.
 */
export function planQwenExecutionStrategy(hardware = {}, { storageAvailableBytes = null, mode = 'auto' } = {}) {
  const hasWebGpu = Boolean(hardware?.hasWebGpu);
  const mem = Number(hardware?.memoryGb) || 4;
  const qwenTotalBytes = MODEL_SPECS.qwen3vl.approxSizeBytes;

  if (storageAvailableBytes !== null && storageAvailableBytes > 0 && storageAvailableBytes < qwenTotalBytes * 1.1) {
    return {
      action: 'skip-quota',
      canCacheWeights: false,
      canAllocateRuntime: false,
      reason: `Insufficient browser storage (${formatBytes(storageAvailableBytes)} free; Qwen3-VL needs ~1.5 GB).`,
    };
  }

  if (mode === 'cache-only') {
    return {
      action: 'cache-only',
      canCacheWeights: true,
      canAllocateRuntime: false,
      reason: 'Pre-downloading verified weights to persistent browser cache without allocating runtime GPU/RAM.',
    };
  }

  if (hasWebGpu && mem >= 6) {
    return {
      action: 'full-webgpu',
      canCacheWeights: true,
      canAllocateRuntime: true,
      backend: 'webgpu',
      reason: `WebGPU and ~${mem} GB RAM detected — eligible for full Qwen3-VL-2B session.`,
    };
  }

  if (mode === 'force-runtime' && mem >= 4) {
    return {
      action: 'cache-then-wasm',
      canCacheWeights: true,
      canAllocateRuntime: true,
      backend: 'wasm',
      reason: 'Running experimental WASM fallback session (slower than WebGPU).',
    };
  }

  return {
    action: 'defer-lightweight',
    canCacheWeights: false,
    canAllocateRuntime: false,
    backend: 'unavailable',
    reason: !hasWebGpu
      ? 'WebGPU unavailable on this device — Core OCR is ready immediately; Qwen3-VL weights remain optional.'
      : `Low device RAM (~${mem} GB) — keeping Core OCR active so the tab stays responsive.`,
  };
}

export class ModelRegistry {
  constructor({
    cacheName = MODEL_CACHE_NAME,
    fetchFn = globalThis.fetch,
    cacheStorage = globalThis.caches,
    store = idbStore,
    nowFn = () => performance?.now ? performance.now() : Date.now(),
  } = {}) {
    this.cacheName = cacheName;
    this.fetchFn = typeof fetchFn === 'function' ? (...args) => fetchFn(...args) : null;
    this.cacheStorage = cacheStorage;
    this.store = store;
    this.nowFn = nowFn;

    this.entries = new Map();
    this.inFlight = new Map();
    this.listeners = new Set();
    this.readinessTier = 'initializing'; // 'initializing' | 'core-ready' | 'advanced-ready'
    this.startupStages = {
      appInit: { status: 'pending', detail: 'Preparing application shell…' },
      primaryOcr: { status: 'pending', detail: 'Waiting for primary OCR…' },
      qwenInit: { status: 'pending', detail: 'Queued after primary OCR…' },
      verification: { status: 'pending', detail: 'Waiting…' },
      warmup: { status: 'pending', detail: 'Waiting…' },
    };
  }

  subscribe(fn) {
    if (typeof fn !== 'function') return () => {};
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  _notify() {
    const snap = this.getSnapshot();
    for (const fn of this.listeners) {
      try { fn(snap); } catch {}
    }
  }

  _ensureEntry(modelId) {
    if (!this.entries.has(modelId)) {
      const spec = MODEL_SPECS[modelId] || { id: modelId, label: modelId, files: [], approxSizeBytes: 0, revision: 'v1' };
      this.entries.set(modelId, {
        id: modelId,
        label: spec.label,
        revision: spec.revision,
        state: ModelState.IDLE,
        statusText: 'Idle',
        loadedBytes: 0,
        totalBytes: spec.approxSizeBytes || 0,
        percent: 0,
        fileCount: spec.files?.length ?? 0,
        verifiedFiles: 0,
        cacheHits: 0,
        cacheMisses: 0,
        downloadMs: null,
        modelInitMs: null,
        backendInitMs: null,
        firstInferenceMs: null,
        lastInferenceMs: null,
        inferenceRuns: 0,
        backend: null,
        cachedOnDisk: false,
        error: null,
      });
    }
    return this.entries.get(modelId);
  }

  _patchEntry(modelId, patch) {
    const entry = this._ensureEntry(modelId);
    Object.assign(entry, patch);
    this._notify();
    return entry;
  }

  setStage(stageKey, status, detail = '') {
    if (this.startupStages[stageKey]) {
      this.startupStages[stageKey] = { status, detail };
      this._notify();
    }
  }

  setReadinessTier(tier) {
    this.readinessTier = tier;
    this._notify();
  }

  getSnapshot() {
    const models = {};
    for (const [k, v] of this.entries.entries()) models[k] = { ...v };
    return {
      readinessTier: this.readinessTier,
      stages: { ...this.startupStages },
      models,
    };
  }

  recordInferenceTiming(modelId, durationMs) {
    const entry = this._ensureEntry(modelId);
    const ms = Math.round(Number(durationMs) || 0);
    entry.inferenceRuns += 1;
    if (entry.firstInferenceMs === null) entry.firstInferenceMs = ms;
    entry.lastInferenceMs = ms;
    this._notify();
  }

  async _openModelCache() {
    if (!this.cacheStorage?.open) return null;
    try {
      return await this.cacheStorage.open(this.cacheName);
    } catch {
      return null;
    }
  }

  async _matchCachedFile(cache, file) {
    if (!cache) return null;
    const hit = await cache.match(file.url, { ignoreVary: true }).catch(() => null);
    if (hit && isCacheableResponse(hit)) return hit;
    if (file.legacyMainUrl) {
      const legacy = await cache.match(file.legacyMainUrl, { ignoreVary: true }).catch(() => null);
      if (legacy && isCacheableResponse(legacy)) return legacy;
    }
    // Also inspect legacy transformers-cache if user previously cached Qwen there.
    if (this.cacheStorage?.open) {
      try {
        const tfCache = await this.cacheStorage.open('transformers-cache');
        for (const u of [file.url, file.legacyMainUrl].filter(Boolean)) {
          const tfHit = await tfCache.match(u, { ignoreVary: true });
          if (tfHit && isCacheableResponse(tfHit)) return tfHit;
        }
      } catch {}
    }
    return null;
  }

  /** Inspect whether every file of a pinned model revision is already verified in Cache Storage. */
  async inspectModelCache(modelId) {
    const spec = MODEL_SPECS[modelId];
    if (!spec) return { cachedAll: false, hitCount: 0, totalFiles: 0, cachedBytes: 0 };
    const cache = await this._openModelCache();
    let hitCount = 0;
    let cachedBytes = 0;
    for (const file of spec.files) {
      const hit = await this._matchCachedFile(cache, file);
      if (hit) {
        hitCount += 1;
        const cl = Number(hit.headers?.get?.('content-length'));
        cachedBytes += Number.isFinite(cl) && cl > 0 ? cl : (file.sizeBytes || 0);
      }
    }
    const cachedAll = spec.files.length > 0 && hitCount === spec.files.length;
    this._patchEntry(modelId, {
      cachedOnDisk: cachedAll,
      cacheHits: hitCount,
      verifiedFiles: hitCount,
    });
    return { cachedAll, hitCount, totalFiles: spec.files.length, cachedBytes };
  }

  /**
   * Fetch & verify a single immutable model file with individual retry and byte progress streaming.
   * Rejects opaque or partial/truncated responses before storing into persistent Cache Storage.
   */
  async _fetchAndCacheSingleFile(cache, file, { onProgress, retries = 2, signal } = {}) {
    const existing = await this._matchCachedFile(cache, file);
    if (existing) {
      const cl = Number(existing.headers?.get?.('content-length'));
      const total = Number.isFinite(cl) && cl > 0 ? cl : (file.sizeBytes || 0);
      onProgress?.(total, total, true);
      return { fromCache: true, bytes: total };
    }

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      throw new Error(`Offline: ${file.path} is not cached yet.`);
    }

    let lastErr = null;
    for (let attempt = 0; attempt <= retries; attempt += 1) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      try {
        const res = await this.fetchFn(file.url, { mode: 'cors', signal });
        if (!isCacheableResponse(res)) {
          throw new Error(`Unexpected response (${res?.status ?? 'network'}) for ${file.path}`);
        }
        const cl = Number(res.headers?.get?.('content-length'));
        const total = Number.isFinite(cl) && cl > 0 ? cl : (file.sizeBytes || 0);

        // Stream bytes to measure real download progress & verify completeness before caching!
        let loaded = 0;
        let buffer;
        if (res.body?.getReader) {
          const reader = res.body.getReader();
          const chunks = [];
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value) {
              chunks.push(value);
              loaded += value.byteLength;
              onProgress?.(loaded, total || loaded, false);
            }
          }
          const combined = new Uint8Array(loaded);
          let offset = 0;
          for (const c of chunks) {
            combined.set(c, offset);
            offset += c.byteLength;
          }
          buffer = combined.buffer;
        } else {
          buffer = await res.arrayBuffer();
          loaded = buffer.byteLength;
          onProgress?.(loaded, total || loaded, false);
        }

        if (loaded === 0) throw new Error(`Empty model file received for ${file.path}`);
        if (Number.isFinite(cl) && cl > 0 && loaded !== cl) {
          throw new Error(`Incomplete download for ${file.path} (${loaded}/${cl} bytes)`);
        }

        if (cache) {
          const headers = new Headers(res.headers);
          headers.set('Content-Length', String(loaded));
          headers.set('X-Walk-Revision', QWEN_PINNED_REVISION);
          const storedResponse = new Response(buffer, { status: 200, statusText: 'OK', headers });
          await cache.put(file.url, storedResponse);
        }
        return { fromCache: false, bytes: loaded };
      } catch (err) {
        if (err?.name === 'AbortError') throw err;
        lastErr = err;
      }
    }
    throw lastErr || new Error(`Failed to fetch ${file.path}`);
  }

  /**
   * Ensure all files for `modelId` are downloaded, verified, and persisted once in Cache Storage.
   * Deduplicates concurrent calls via `this.inFlight` and runs files sequentially for predictable memory.
   */
  async ensureModelFilesCached(modelId, { signal, retries = 2, onProgress } = {}) {
    const cacheKey = `files:${modelId}`;
    if (this.inFlight.has(cacheKey)) return this.inFlight.get(cacheKey);

    const spec = MODEL_SPECS[modelId];
    if (!spec) throw new Error(`Unknown model specification: ${modelId}`);

    const task = (async () => {
      const started = this.nowFn();
      this._patchEntry(modelId, { state: ModelState.CHECKING_CACHE, statusText: 'Checking local cache…', error: null });
      const cache = await this._openModelCache();

      const progressMap = new Map(
        spec.files.map((f) => [f.path, { loadedBytes: 0, totalBytes: f.sizeBytes || 0, completed: false }]),
      );

      let cacheHits = 0;
      let cacheMisses = 0;

      for (const file of spec.files) {
        if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
        const info = await this._fetchAndCacheSingleFile(cache, file, {
          retries,
          signal,
          onProgress: (loaded, total, fromCache) => {
            const rec = progressMap.get(file.path);
            rec.loadedBytes = loaded;
            rec.totalBytes = Math.max(rec.totalBytes, total);
            if (loaded >= rec.totalBytes && rec.totalBytes > 0) rec.completed = true;
            const agg = aggregateFileProgress(progressMap);
            this._patchEntry(modelId, {
              state: fromCache ? ModelState.RESTORING : ModelState.DOWNLOADING,
              statusText: fromCache
                ? `Restoring ${spec.label} from cache (${agg.percent}%)`
                : `Downloading ${file.path.split('/').pop()} (${agg.percent}%)`,
              loadedBytes: agg.loadedBytes,
              totalBytes: agg.totalBytes,
              percent: agg.percent,
              verifiedFiles: agg.completedFiles,
            });
            onProgress?.(agg, file);
          },
        });

        const rec = progressMap.get(file.path);
        rec.loadedBytes = info.bytes;
        rec.totalBytes = Math.max(rec.totalBytes, info.bytes);
        rec.completed = true;
        if (info.fromCache) cacheHits += 1;
        else cacheMisses += 1;

        const agg = aggregateFileProgress(progressMap);
        this._patchEntry(modelId, {
          loadedBytes: agg.loadedBytes,
          totalBytes: agg.totalBytes,
          percent: agg.percent,
          verifiedFiles: agg.completedFiles,
          cacheHits,
          cacheMisses,
        });
      }

      this._patchEntry(modelId, { state: ModelState.VERIFYING, statusText: 'Verifying cached model files…' });
      try {
        // Run inside try/finally so the returned promise never forks an uncaught .finally() branch
        const verified = await this.inspectModelCache(modelId);
        const elapsedMs = Math.round(this.nowFn() - started);

        await this.store.put('modelManifests', {
          id: `${modelId}@${spec.revision}`,
          modelId,
          revision: spec.revision,
          fileCount: spec.files.length,
          verifiedFiles: verified.hitCount,
          totalBytes: verified.cachedBytes,
          verifiedAt: new Date().toISOString(),
        });

        this._patchEntry(modelId, {
          downloadMs: cacheMisses > 0 ? elapsedMs : 0,
          cachedOnDisk: verified.cachedAll,
          cacheHits,
          cacheMisses,
          percent: 100,
          statusText: verified.cachedAll
            ? (cacheMisses === 0 ? 'Restored & verified from cache' : 'Downloaded & verified')
            : 'Partially cached',
        });

        return { ...verified, cacheHits, cacheMisses, elapsedMs };
      } finally {
        this.inFlight.delete(cacheKey);
      }
    })();

    // Ensure any failure before return above also clears inFlight without forking a separate rejected promise
    const guarded = task.catch((err) => {
      this.inFlight.delete(cacheKey);
      throw err;
    });
    this.inFlight.set(cacheKey, guarded);
    return guarded;
  }

  /** Helper returning which PaddleOCR model ID matches current hardware. */
  getPrimaryPaddleId(hardware = {}) {
    const tier = selectPaddleModelTier(hardware);
    return tier.id === PADDLE_MODEL_TIERS.tiny.id ? 'paddleocr-tiny' : 'paddleocr-small';
  }

  /** Clear cached AI model weights & manifests ONLY — strictly preserves user discoveries & locations! */
  async clearModelCaches() {
    const removed = [];
    if (this.cacheStorage?.delete) {
      for (const name of [this.cacheName, 'transformers-cache']) {
        try {
          if (await this.cacheStorage.delete(name)) removed.push(name);
        } catch {}
      }
    }
    await this.store.clearStore('modelManifests').catch(() => {});
    for (const modelId of this.entries.keys()) {
      this._patchEntry(modelId, {
        state: ModelState.IDLE,
        statusText: 'Cache cleared',
        loadedBytes: 0,
        percent: 0,
        verifiedFiles: 0,
        cacheHits: 0,
        cacheMisses: 0,
        cachedOnDisk: false,
      });
    }
    return { removed };
  }
}

export const modelRegistry = new ModelRegistry();
