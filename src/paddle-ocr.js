// Engine A: Official PaddleOCR PP-OCRv6 Browser OCR Engine (@paddleocr/paddleocr-js@0.4.2).
//
// Verified browser/CDN/CORS compatibility (zero build step, GitHub Pages ready):
//   - Package URL: https://cdn.jsdelivr.net/npm/@paddleocr/paddleocr-js@0.4.2/+esm (CORS *)
//   - Model tiers (Baidu BOS GET returns Access-Control-Allow-Origin for browser origins):
//       PP-OCRv6_small : det 9.89 MB + rec 21.32 MB = 31.21 MB total (balanced / high hardware)
//       PP-OCRv6_tiny  : det 1.79 MB + rec  4.53 MB =  6.32 MB total (low hardware / constrained RAM)
//   - Runtime: onnxruntime-web (WebGPU -> WASM auto fallback) + Worker -> main-thread fallback
//     (handles cross-origin Worker restrictions cleanly on GitHub Pages!).
//   - Preserves clean modular adapter interface so Tesseract.js@5 remains an independent fallback
//     and cross-check engine (Engine B).
import { ModelState, modelRegistry } from './model-registry.js';
import { classifyConfidence, extractTextEntities, formatCleanOcrLines } from './ocr.js';

export const PADDLE_OCR_CDN_URL = 'https://cdn.jsdelivr.net/npm/@paddleocr/paddleocr-js@0.4.2/+esm';

export const PADDLE_MODEL_TIERS = Object.freeze({
  tiny: {
    id: 'tiny',
    label: 'PP-OCRv6_tiny',
    detModelName: 'PP-OCRv6_tiny_det',
    recModelName: 'PP-OCRv6_tiny_rec',
    approxSizeMb: 6.32,
  },
  small: {
    id: 'small',
    label: 'PP-OCRv6_small',
    detModelName: 'PP-OCRv6_small_det',
    recModelName: 'PP-OCRv6_small_rec',
    approxSizeMb: 31.21,
  },
});

const instanceCache = new Map(); // tierId -> Promise<{ ocr, tier, backend, workerUsed }>

/** Pure helper: pick the right PP-OCRv6 model tier based on hardware profile. */
export function selectPaddleModelTier(hardware = {}) {
  const tier = hardware?.tier || 'balanced';
  const mem = Number(hardware?.memoryGb) || 4;
  if (tier === 'low' || mem <= 2) return PADDLE_MODEL_TIERS.tiny;
  return PADDLE_MODEL_TIERS.small;
}

/** Pure helper: convert polygon `[[x,y], ...]` to `{ minX, minY, maxX, maxY, width, height }`. */
export function polygonToBox(poly) {
  if (!Array.isArray(poly) || !poly.length) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const pt of poly) {
    const x = Array.isArray(pt) ? Number(pt[0]) : Number(pt?.x);
    const y = Array.isArray(pt) ? Number(pt[1]) : Number(pt?.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  if (!Number.isFinite(minX)) return null;
  return {
    minX: Math.round(minX),
    minY: Math.round(minY),
    maxX: Math.round(maxX),
    maxY: Math.round(maxY),
    width: Math.max(1, Math.round(maxX - minX)),
    height: Math.max(1, Math.round(maxY - minY)),
  };
}

/**
 * Pure helper: sort PaddleOCR detected items into natural reading order (top-to-bottom, left-to-right).
 * Crucial for multi-line billboards like "ALLY / DO IT RIGHT / Start a new year with a bank...".
 */
export function sortOcrItemsReadingOrder(items = []) {
  return [...items].sort((a, b) => {
    const ba = a.box || polygonToBox(a.poly);
    const bb = b.box || polygonToBox(b.poly);
    if (!ba || !bb) return 0;
    const avgH = Math.max(12, Math.min(ba.height, bb.height) * 0.65);
    if (Math.abs(ba.minY - bb.minY) > avgH) return ba.minY - bb.minY;
    return ba.minX - bb.minX;
  });
}

/**
 * Pure helper: normalize raw `@paddleocr/paddleocr-js` `predict()` output into the app's standard OCR shape.
 */
export function normalizePaddleOcrResult(rawResults, {
  modelTier = PADDLE_MODEL_TIERS.small,
  runtime = null,
  imageWidth = 0,
  imageHeight = 0,
} = {}) {
  const first = Array.isArray(rawResults) ? rawResults[0] : rawResults;
  const rawItems = Array.isArray(first?.items) ? first.items : [];

  const parsedItems = rawItems
    .map((item) => {
      const text = String(item?.text ?? '').trim();
      const rawScore = Number(item?.score ?? 0);
      const pct = rawScore <= 1 ? Math.round(rawScore * 100) : Math.round(rawScore);
      const box = polygonToBox(item?.poly);
      return {
        text,
        confidence: Math.max(0, Math.min(100, pct)),
        rawScore,
        poly: item?.poly ?? null,
        box,
      };
    })
    .filter((x) => x.text.length >= 1 && x.confidence >= 22);

  const ordered = sortOcrItemsReadingOrder(parsedItems);

  // Merge adjacent tokens on the same visual line when Paddle returns word/phrase segments.
  const lineGroups = [];
  for (const item of ordered) {
    const prev = lineGroups[lineGroups.length - 1];
    if (prev && item.box && prev.box) {
      const verticalOverlap = Math.abs(item.box.minY - prev.box.minY) <= Math.max(10, Math.min(item.box.height, prev.box.height) * 0.6);
      const horizGap = item.box.minX - prev.box.maxX;
      if (verticalOverlap && horizGap >= -12 && horizGap <= Math.max(40, item.box.height * 2.2)) {
        prev.text = `${prev.text} ${item.text}`.trim();
        prev.scores.push(item.confidence);
        prev.box = {
          minX: Math.min(prev.box.minX, item.box.minX),
          minY: Math.min(prev.box.minY, item.box.minY),
          maxX: Math.max(prev.box.maxX, item.box.maxX),
          maxY: Math.max(prev.box.maxY, item.box.maxY),
          width: Math.max(prev.box.maxX, item.box.maxX) - Math.min(prev.box.minX, item.box.minX),
          height: Math.max(prev.box.maxY, item.box.maxY) - Math.min(prev.box.minY, item.box.minY),
        };
        continue;
      }
    }
    lineGroups.push({ text: item.text, scores: [item.confidence], box: item.box ? { ...item.box } : null });
  }

  const combinedText = lineGroups.map((l) => l.text).join('\n').trim();
  const weightedScoreSum = ordered.reduce((s, x) => s + x.confidence * Math.max(1, x.text.length), 0);
  const weightTotal = ordered.reduce((s, x) => s + Math.max(1, x.text.length), 0);
  const avgConfidence = weightTotal > 0 ? Math.round(weightedScoreSum / weightTotal) : 0;

  const words = [];
  for (const item of ordered) {
    for (const tok of item.text.split(/\s+/).filter(Boolean)) {
      words.push({
        text: tok,
        confidence: item.confidence,
        level: classifyConfidence(item.confidence),
        box: item.box,
      });
    }
  }

  const entities = extractTextEntities(combinedText);
  const formatted = formatCleanOcrLines(combinedText, {
    agreementScore: avgConfidence >= 70 ? 0.85 : 0.45,
    confidence: avgConfidence,
    uncertainTokens: ordered.filter((i) => i.confidence < 58).flatMap((i) => i.text.split(/\s+/)),
  });

  const effectiveRuntime = runtime || first?.runtime || null;
  const metrics = first?.metrics || null;

  return {
    ok: true,
    engine: 'paddleocr-pp-ocrv6',
    modelTier: modelTier.label,
    rawText: formatted.cleanLines.join('\n') || combinedText,
    originalRawText: combinedText,
    cleanLines: formatted.cleanLines,
    possibleLines: formatted.possibleLines,
    confidence: avgConfidence,
    confidenceLabel: classifyConfidence(avgConfidence),
    words,
    boxes: ordered.map((i) => ({ text: i.text, confidence: i.confidence, box: i.box })),
    entities,
    bestPass: `${modelTier.label} (${effectiveRuntime?.recProvider || effectiveRuntime?.requestedBackend || 'auto'})`,
    passSummaries: [{
      passName: modelTier.label,
      confidence: avgConfidence,
      length: combinedText.length,
    }],
    agreementScore: ordered.length ? (ordered.filter((x) => x.confidence >= 60).length / ordered.length) : 0,
    uncertainTokens: ordered.filter((i) => i.confidence < 58).map((i) => i.text).slice(0, 8),
    runtime: effectiveRuntime,
    metrics,
    imageSize: first?.image || { width: imageWidth, height: imageHeight },
    diagnostics: {
      engine: 'paddleocr-pp-ocrv6',
      modelTier: modelTier.label,
      approxModelMb: modelTier.approxSizeMb,
      bestPass: modelTier.label,
      rawConfidence: avgConfidence,
      detectedBoxes: ordered.length,
      detProvider: effectiveRuntime?.detProvider || null,
      recProvider: effectiveRuntime?.recProvider || null,
      webgpuAvailable: Boolean(effectiveRuntime?.webgpuAvailable),
      detMs: metrics?.detMs ?? null,
      recMs: metrics?.recMs ?? null,
      totalMs: metrics?.totalMs ?? null,
      passSummaries: [{ passName: modelTier.label, confidence: avgConfidence, length: combinedText.length }],
      uncertainTokens: ordered.filter((i) => i.confidence < 58).map((i) => i.text).slice(0, 8),
    },
  };
}

/**
 * Lazy-load and cache a PaddleOCR PP-OCRv6 instance.
 * Automatically tries Worker + Auto (WebGPU -> WASM), gracefully falling back to
 * main-thread WASM if a cross-origin Worker or WebGPU init fails.
 */
export async function getPaddleOcrInstance({ hardware = {}, onProgress } = {}) {
  const tier = selectPaddleModelTier(hardware);
  if (instanceCache.has(tier.id)) return instanceCache.get(tier.id);

  const p = (async () => {
    onProgress?.(`Loading PaddleOCR ${tier.label} (~${tier.approxSizeMb} MB)…`);
    const mod = await import(/* @vite-ignore */ PADDLE_OCR_CDN_URL);
    const PaddleOCR = mod.PaddleOCR ?? mod.default?.PaddleOCR;
    if (!PaddleOCR?.create) throw new Error('PaddleOCR runtime unavailable.');

    const baseOpts = {
      textDetectionModelName: tier.detModelName,
      textRecognitionModelName: tier.recModelName,
      textDetThresh: 0.25,
      textDetBoxThresh: 0.45,
      textRecScoreThresh: 0.25,
    };

    const attempts = [
      { worker: true, backend: hardware?.backendPreference === 'webgpu' ? 'auto' : 'wasm' },
      { worker: false, backend: hardware?.backendPreference === 'webgpu' ? 'auto' : 'wasm' },
      { worker: false, backend: 'wasm' },
    ];

    let lastErr = null;
    for (const cfg of attempts) {
      try {
        const ocr = await PaddleOCR.create({
          ...baseOpts,
          worker: cfg.worker,
          ortOptions: { backend: cfg.backend },
        });
        return { ocr, tier, workerUsed: cfg.worker, backend: cfg.backend };
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr || new Error('Could not initialize PaddleOCR PP-OCRv6.');
  })();

  instanceCache.set(tier.id, p);
  p.catch(() => { instanceCache.delete(tier.id); });
  return p;
}

/**
 * Prepare, cache, verify, initialize, and warm up the primary PaddleOCR PP-OCRv6 engine.
 * Safe to invoke concurrently; shared promise & ModelRegistry deduplicate work.
 */
export async function preparePaddleOcr({ hardware = {}, signal, onProgress } = {}) {
  const tier = selectPaddleModelTier(hardware);
  const modelId = modelRegistry.getPrimaryPaddleId(hardware);

  modelRegistry.setStage('primaryOcr', 'loading', `Preparing ${tier.label}…`);
  await modelRegistry.ensureModelFilesCached(modelId, { signal });

  modelRegistry._patchEntry(modelId, {
    state: ModelState.INITIALIZING,
    statusText: `Initialising ${tier.label} runtime…`,
  });
  const initStart = performance?.now ? performance.now() : Date.now();
  const inst = await getPaddleOcrInstance({ hardware, onProgress });
  const initMs = Math.round((performance?.now ? performance.now() : Date.now()) - initStart);

  modelRegistry._patchEntry(modelId, {
    state: ModelState.WARMING_UP,
    statusText: `Warming up ${tier.label} (${inst.backend})…`,
    modelInitMs: initMs,
    backendInitMs: initMs,
    backend: inst.backend,
  });

  // Run lightweight non-blocking warm-up inference on a small synthetic canvas so
  // first real user selection does not suffer cold WASM/WebGPU shader compilation lag.
  if (typeof document !== 'undefined') {
    try {
      const c = document.createElement('canvas');
      c.width = 128;
      c.height = 48;
      const ctx = c.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, c.width, c.height);
        ctx.fillStyle = '#111111';
        ctx.font = 'bold 20px sans-serif';
        ctx.fillText('WALK', 24, 32);
      }
      const wStart = performance?.now ? performance.now() : Date.now();
      await inst.ocr.predict(c);
      const wMs = Math.round((performance?.now ? performance.now() : Date.now()) - wStart);
      modelRegistry.recordInferenceTiming(modelId, wMs);
      c.width = 0;
      c.height = 0;
    } catch {
      // Warm-up failure is non-fatal if ORT session still initialized cleanly.
    }
  }

  modelRegistry._patchEntry(modelId, {
    state: ModelState.READY,
    statusText: `Ready (${inst.backend})`,
    percent: 100,
  });
  modelRegistry.setStage('primaryOcr', 'done', `${tier.label} ready (${inst.backend})`);
  modelRegistry.setReadinessTier('core-ready');
  return { ...inst, modelId, initMs };
}

/** Run PaddleOCR PP-OCRv6 on an unmodified RGB canvas crop (with timeout & abort support). */
export async function runPaddleOcr(cropCanvas, {
  hardware = {},
  signal,
  timeoutMs = 35000,
  onProgress,
} = {}) {
  if (!cropCanvas || typeof document === 'undefined') {
    throw new Error('Image crop unavailable for PaddleOCR.');
  }
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

  const modelId = modelRegistry.getPrimaryPaddleId(hardware);
  const { ocr, tier, workerUsed, backend } = await getPaddleOcrInstance({ hardware, onProgress });
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

  onProgress?.(`Reading text with PaddleOCR ${tier.label}…`);

  let timeoutId = null;
  const infStart = performance?.now ? performance.now() : Date.now();
  try {
    const predictPromise = ocr.predict(cropCanvas);
    const guardPromise = new Promise((_, reject) => {
      timeoutId = globalThis.setTimeout?.(() => reject(new Error(`PaddleOCR timed out after ${timeoutMs}ms`)), timeoutMs);
      if (signal) {
        signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
      }
    });
    const raw = await Promise.race([predictPromise, guardPromise]);
    const infMs = Math.round((performance?.now ? performance.now() : Date.now()) - infStart);
    modelRegistry.recordInferenceTiming(modelId, infMs);
    return normalizePaddleOcrResult(raw, {
      modelTier: tier,
      runtime: { requestedBackend: backend, workerUsed },
      imageWidth: cropCanvas.width,
      imageHeight: cropCanvas.height,
    });
  } finally {
    if (timeoutId) globalThis.clearTimeout?.(timeoutId);
  }
}

/** Release cached PaddleOCR workers/sessions cleanly if user wants to free memory. */
export async function disposePaddleOcr() {
  for (const [, promise] of instanceCache.entries()) {
    try {
      const inst = await promise;
      await inst?.ocr?.dispose?.();
    } catch {
      // Ignore cleanup errors.
    }
  }
  instanceCache.clear();
}
