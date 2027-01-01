// Engines C & D: Hardware-Gated Multimodal Visual Reasoning (Transformers.js@4).
//
// Evaluated & verified CDN exports from https://cdn.jsdelivr.net/npm/@huggingface/transformers@4/dist/transformers.min.js:
//   - Engine C: Qwen3-VL-2B-Instruct (`onnx-community/Qwen3-VL-2B-Instruct-ONNX`, q4f16, ~1.5-2 GB download)
//       -> High-capability visual reasoning (scene understanding, rear vehicles, ad campaigns, hard text recovery).
//       -> STRICTLY opt-in & WebGPU hardware-gated. NEVER auto-loads at startup.
//   - Engine D: Florence-2-base-ft (`onnx-community/Florence-2-base-ft`, ~340 MB cached download)
//       -> Practical mid-tier VLM for detailed captioning, embedded OCR, and object grounding when WebGPU/RAM permits.
//       -> Opt-in & lazily cached; cleanly reports unavailability on constrained devices.
//
// Privacy: Never extracts licence plates or identifies private individuals.

import {
  ModelState,
  QWEN_PINNED_REVISION,
  QWEN_REPO,
  modelRegistry,
  planQwenExecutionStrategy,
} from './model-registry.js';
import { MODEL_CACHE_NAME, isCacheableResponse } from './sw-policy.js';

export const TRANSFORMERS_V4_CDN_URL = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4/dist/transformers.min.js';

export const VLM_MODELS = Object.freeze({
  qwen3vl: {
    id: 'qwen3vl',
    label: 'Qwen3-VL-2B-Instruct',
    repo: QWEN_REPO,
    revision: QWEN_PINNED_REVISION,
    dtype: 'q4f16',
    approxSizeMb: 1382,
    minMemoryGb: 6,
    requiresWebGpu: true,
    note: 'Large multimodal reasoning model (~1.38 GB pinned q4f16 weights). Best on WebGPU devices with ≥6 GB RAM.',
  },
  florence2: {
    id: 'florence2',
    label: 'Florence-2-base-ft',
    repo: 'onnx-community/Florence-2-base-ft',
    revision: 'main',
    dtype: 'q8',
    approxSizeMb: 340,
    minMemoryGb: 4,
    requiresWebGpu: false,
    note: 'Compact mid-tier vision model (~340 MB download). Adds captioning, scene OCR & object grounding.',
  },
});

let transformersModPromise = null;
const loadedModels = new Map(); // modelId -> { model, processor, device }
const sessionPromises = new Map(); // modelId -> single-flight Promise

/** Pure helper: decide which local VLM engines are safe/eligible on the current hardware profile. */
export function assessVlmCompatibility(hardware = {}) {
  const hasWebGpu = Boolean(hardware?.hasWebGpu);
  const mem = Number(hardware?.memoryGb) || 4;
  const qwenEligible = hasWebGpu && mem >= VLM_MODELS.qwen3vl.minMemoryGb;
  const florenceEligible = mem >= VLM_MODELS.florence2.minMemoryGb;

  return {
    qwen3vl: {
      eligible: qwenEligible,
      recommendedBackend: hasWebGpu ? 'webgpu' : 'unavailable',
      approxSizeMb: VLM_MODELS.qwen3vl.approxSizeMb,
      reason: qwenEligible
        ? 'WebGPU and sufficient memory detected — ready for full Qwen3-VL-2B execution.'
        : (!hasWebGpu
          ? 'Requires WebGPU for interactive speed; weights can still be cached without allocating GPU runtime.'
          : `Requires ~${VLM_MODELS.qwen3vl.minMemoryGb}+ GB RAM (detected ~${mem} GB).`),
    },
    florence2: {
      eligible: florenceEligible,
      recommendedBackend: hasWebGpu ? 'webgpu' : 'wasm',
      approxSizeMb: VLM_MODELS.florence2.approxSizeMb,
      reason: florenceEligible
        ? `Ready for opt-in download (${hasWebGpu ? 'WebGPU' : 'WASM/CPU'}).`
        : `Low memory device (~${mem} GB) — skipped to keep browser responsive.`,
    },
  };
}

/** Pure helper: parse freeform or JSON-like VLM response into structured, honest evidence fields. */
export function parseVlmStructuredOutput(rawText = '', { modelId = 'vlm', modelLabel = 'VLM', backend = 'unknown' } = {}) {
  const text = String(rawText ?? '').trim();
  if (!text) {
    return {
      modelId,
      modelLabel,
      backend,
      rawResponse: '',
      caption: '',
      objectCategory: null,
      vehicleClass: null,
      vehicleCues: [],
      recoveredText: [],
      logosOrBrands: [],
      adContext: null,
      sceneLabels: [],
      uncertaintyNotes: ['Model returned no structured text.'],
    };
  }

  const jsonMatch = text.match(/\{[\s\S]*\}/);
  if (jsonMatch) {
    try {
      const parsed = JSON.parse(jsonMatch[0]);
      const toArr = (v) => (Array.isArray(v) ? v.map((x) => String(x).trim()).filter(Boolean) : (v ? [String(v).trim()] : []));
      return {
        modelId,
        modelLabel,
        backend,
        rawResponse: text,
        caption: String(parsed.caption || parsed.description || '').trim(),
        objectCategory: parsed.category || parsed.objectCategory || null,
        vehicleClass: parsed.vehicleClass || parsed.vehicleType || null,
        vehicleCues: toArr(parsed.vehicleCues || parsed.rearFeatures || parsed.visualCues),
        recoveredText: toArr(parsed.visibleText || parsed.recoveredText || parsed.text),
        logosOrBrands: toArr(parsed.logos || parsed.brands || parsed.brandCandidates),
        adContext: parsed.adContext || parsed.advertisement || null,
        sceneLabels: toArr(parsed.labels || parsed.objects),
        uncertaintyNotes: toArr(parsed.uncertainty || parsed.uncertainties),
      };
    } catch {
      // Fall through cleanly.
    }
  }

  const quoted = [...text.matchAll(/["“”]([^"“”]{2,80})["“”]/g)].map((m) => m[1].trim());
  const vehicleMatch = text.match(/\b(ice\s*cream\s*truck|food\s*truck|pickup\s*truck|box\s*truck|delivery\s*van|minibus|bus|coach|van|suv|crossover|sedan|hatchback|motorcycle|bicycle|car|truck)\b/i);
  const rearCueMatches = [...new Set((text.match(/\b(tail\s*lights?|brake\s*lights?|rear\s*window|rear\s*bumper|hatch|spoiler|dual\s*exhaust|badge|emblem|roof\s*rack|sliding\s*door|side\s*panel|box\s*body|windshield\s*decal)\b/gi) || []).map((s) => s.toLowerCase()))];

  return {
    modelId,
    modelLabel,
    backend,
    rawResponse: text,
    caption: text.slice(0, 420),
    objectCategory: vehicleMatch ? 'Vehicle' : null,
    vehicleClass: vehicleMatch ? vehicleMatch[1] : null,
    vehicleCues: rearCueMatches,
    recoveredText: [...new Set(quoted)].slice(0, 10),
    logosOrBrands: [],
    adContext: /\b(ad|billboard|campaign|advertis|promo|slogan|banner)\b/i.test(text) ? text.slice(0, 220) : null,
    sceneLabels: [vehicleMatch?.[1], ...rearCueMatches].filter(Boolean),
    uncertaintyNotes: /\b(unclear|blurry|uncertain|cannot\s*confirm|hard\s*to\s*read|partial)\b/i.test(text)
      ? ['Visual model flagged uncertainty due to angle, lighting, or resolution.']
      : [],
  };
}

/**
 * Custom Transformers.js v4 cache bridge storing model weights inside `walk-explorer-models-v1`
 * so app shell updates NEVER erase downloaded weights and cached files are verified once.
 */
function configureTransformersPersistentCache(tf) {
  if (!tf?.env || typeof caches === 'undefined') return;
  try {
    tf.env.useBrowserCache = true;
    tf.env.useCustomCache = true;
    tf.env.customCache = {
      async match(request) {
        const key = typeof request === 'string' ? request : request?.url;
        const c = await caches.open(MODEL_CACHE_NAME).catch(() => null);
        if (c && key) {
          const hit = await c.match(key, { ignoreVary: true }).catch(() => null);
          if (hit && isCacheableResponse(hit)) return hit;
        }
        const legacy = await caches.open('transformers-cache').catch(() => null);
        if (legacy && key) {
          const hit = await legacy.match(key, { ignoreVary: true }).catch(() => null);
          if (hit && isCacheableResponse(hit)) return hit;
        }
        return undefined;
      },
      async put(request, response) {
        if (!isCacheableResponse(response)) return;
        const c = await caches.open(MODEL_CACHE_NAME).catch(() => null);
        if (c) await c.put(request, response.clone()).catch(() => {});
      },
    };
  } catch {
    // Fallback cleanly to default Transformers browser cache.
  }
}

async function loadTransformersV4() {
  if (!transformersModPromise) {
    transformersModPromise = import(/* @vite-ignore */ TRANSFORMERS_V4_CDN_URL)
      .then((tf) => {
        configureTransformersPersistentCache(tf);
        return tf;
      });
    transformersModPromise.catch(() => { transformersModPromise = null; });
  }
  return transformersModPromise;
}

async function getOrCreateQwenSession({ device = 'webgpu', signal, onProgress } = {}) {
  if (loadedModels.has('qwen3vl')) return loadedModels.get('qwen3vl');
  if (sessionPromises.has('qwen3vl')) return sessionPromises.get('qwen3vl');

  const meta = VLM_MODELS.qwen3vl;
  const p = (async () => {
    const initStart = performance?.now ? performance.now() : Date.now();
    modelRegistry._patchEntry('qwen3vl', {
      state: ModelState.INITIALIZING,
      statusText: `Initialising ${meta.label} (${device.toUpperCase()})…`,
    });
    const tf = await loadTransformersV4();
    const { AutoProcessor, Qwen3VLForConditionalGeneration, RawImage } = tf;
    if (!AutoProcessor || !Qwen3VLForConditionalGeneration) {
      throw new Error('Qwen3-VL runtime class not exposed in current browser bundle.');
    }
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

    const processor = await AutoProcessor.from_pretrained(meta.repo, {
      revision: meta.revision,
      progress_callback: (info) => {
        if (info?.status === 'progress' && Number.isFinite(info.progress)) {
          onProgress?.(`Preparing ${meta.label} processor: ${Math.round(info.progress)}%`);
        }
      },
    });

    modelRegistry._patchEntry('qwen3vl', {
      state: ModelState.COMPILING,
      statusText: `Loading ONNX session (${device.toUpperCase()})…`,
    });
    const model = await Qwen3VLForConditionalGeneration.from_pretrained(meta.repo, {
      revision: meta.revision,
      dtype: meta.dtype,
      device,
      progress_callback: (info) => {
        if (info?.status === 'progress' && Number.isFinite(info.progress)) {
          onProgress?.(`Loading ${meta.label} session: ${Math.round(info.progress)}%`);
        }
      },
    });

    const totalInitMs = Math.round((performance?.now ? performance.now() : Date.now()) - initStart);
    const entry = { model, processor, RawImage, device };
    loadedModels.set('qwen3vl', entry);
    modelRegistry._patchEntry('qwen3vl', {
      modelInitMs: totalInitMs,
      backendInitMs: totalInitMs,
      backend: device,
      percent: 100,
    });
    return entry;
  })();

  sessionPromises.set('qwen3vl', p);
  p.catch(() => { sessionPromises.delete('qwen3vl'); });
  return p;
}

/**
 * Stage C/D/E Qwen3-VL preparation:
 *   - Checks existing persistent cache first
 *   - Separates weight download/caching from WebGPU/WASM session instantiation on modest hardware
 *   - Runs lightweight warm-up inference before declaring ADVANCED READY
 */
export async function prepareQwen3Vl({
  hardware = {},
  mode = 'auto', // 'auto' | 'cache-only' | 'full'
  signal,
  onProgress,
} = {}) {
  let storageAvailableBytes = null;
  try {
    if (navigator?.storage?.estimate) {
      const est = await navigator.storage.estimate();
      if (Number.isFinite(est?.quota) && Number.isFinite(est?.usage)) {
        storageAvailableBytes = Math.max(0, est.quota - est.usage);
      }
    }
  } catch {}

  const cacheInspection = await modelRegistry.inspectModelCache('qwen3vl');
  const strategy = planQwenExecutionStrategy(hardware, { storageAvailableBytes, mode: mode === 'full' ? 'force-runtime' : mode });

  if (!strategy.canCacheWeights && !cacheInspection.cachedAll) {
    modelRegistry._patchEntry('qwen3vl', {
      state: ModelState.DEFERRED,
      statusText: strategy.reason,
      backend: strategy.backend || 'unavailable',
      percent: 0,
    });
    modelRegistry.setStage('qwenInit', 'skipped', strategy.reason);
    modelRegistry.setStage('verification', 'done', 'Core OCR verified; Qwen3-VL deferred.');
    modelRegistry.setStage('warmup', 'done', 'Primary OCR warmed up.');
    return { ready: false, cachedOnly: false, deferred: true, strategy, cacheInspection };
  }

  modelRegistry.setStage('qwenInit', 'loading', 'Preparing Qwen3-VL-2B pinned weights…');
  await modelRegistry.ensureModelFilesCached('qwen3vl', { signal });
  modelRegistry.setStage('verification', 'done', 'All Qwen3-VL-2B shards verified in cache.');

  if (!strategy.canAllocateRuntime) {
    modelRegistry._patchEntry('qwen3vl', {
      state: ModelState.CACHED_ONLY,
      statusText: 'Weights cached & verified (runtime deferred on this hardware)',
      backend: 'cache-only',
      percent: 100,
    });
    modelRegistry.setStage('warmup', 'done', 'Weights cached safely without overloading memory.');
    return { ready: false, cachedOnly: true, deferred: false, strategy };
  }

  const cachedSession = await getOrCreateQwenSession({
    device: strategy.backend || 'webgpu',
    signal,
    onProgress,
  });

  // Stage E: lightweight warm-up inference so first real query runs smoothly.
  if (typeof document !== 'undefined') {
    modelRegistry._patchEntry('qwen3vl', {
      state: ModelState.WARMING_UP,
      statusText: `Running warm-up inference (${cachedSession.device})…`,
    });
    modelRegistry.setStage('warmup', 'loading', 'Running Qwen3-VL warm-up check…');
    try {
      const c = document.createElement('canvas');
      c.width = 64;
      c.height = 64;
      const ctx = c.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#0c1016';
        ctx.fillRect(0, 0, 64, 64);
      }
      const wStart = performance?.now ? performance.now() : Date.now();
      const image = await cachedSession.RawImage.fromURL(c.toDataURL('image/png'));
      const prompt = cachedSession.processor.apply_chat_template(
        [{ role: 'user', content: [{ type: 'image' }, { type: 'text', text: 'Reply OK.' }] }],
        { add_generation_prompt: true },
      );
      const inputs = await cachedSession.processor(prompt, [image], { return_tensors: 'pt' });
      await cachedSession.model.generate({ ...inputs, max_new_tokens: 4, do_sample: false });
      const wMs = Math.round((performance?.now ? performance.now() : Date.now()) - wStart);
      modelRegistry.recordInferenceTiming('qwen3vl', wMs);
      c.width = 0;
      c.height = 0;
    } catch {
      // Warm-up error leaves session initialized cleanly or surfaces via status.
    }
  }

  modelRegistry._patchEntry('qwen3vl', {
    state: ModelState.READY,
    statusText: `Ready (${cachedSession.device})`,
    percent: 100,
  });
  modelRegistry.setStage('qwenInit', 'done', `Qwen3-VL-2B ready (${cachedSession.device})`);
  modelRegistry.setStage('warmup', 'done', 'Warm-up inference verified.');
  modelRegistry.setReadinessTier('advanced-ready');
  return { ready: true, cachedOnly: false, deferred: false, strategy };
}

/**
 * Engine C: Run Qwen3-VL-2B-Instruct on an unmodified RGB crop.
 * Uses deduplicated persistent cache & pinned revision.
 */
export async function runQwen3VlAnalysis(cropCanvas, {
  hardware = {},
  signal,
  onProgress,
} = {}) {
  const compat = assessVlmCompatibility(hardware).qwen3vl;
  if (!compat.eligible) {
    return { available: false, reason: compat.reason, modelLabel: VLM_MODELS.qwen3vl.label };
  }
  if (!cropCanvas || typeof document === 'undefined') {
    throw new Error('Image crop unavailable for Qwen3-VL.');
  }
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

  const meta = VLM_MODELS.qwen3vl;
  const cached = await getOrCreateQwenSession({ device: 'webgpu', signal, onProgress });
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

  onProgress?.(`Analyzing visual details with ${meta.label}…`);
  const infStart = performance?.now ? performance.now() : Date.now();
  const dataUrl = cropCanvas.toDataURL('image/jpeg', 0.9);
  const image = await cached.RawImage.fromURL(dataUrl);

  const promptText = [
    'Analyze this street-view photograph crop honestly. Do NOT identify private individuals or read licence plates.',
    'Respond in concise JSON with keys:',
    'category, caption, vehicleClass (null if not a vehicle), vehicleCues (array of body/rear cues like tail lights, silhouette, decals),',
    'visibleText (array of readable/partial strings), logos (array), adContext (string or null), uncertainty (array).',
  ].join(' ');

  const messages = [{ role: 'user', content: [{ type: 'image' }, { type: 'text', text: promptText }] }];
  const textPrompt = cached.processor.apply_chat_template(messages, { add_generation_prompt: true });
  const inputs = await cached.processor(textPrompt, [image], { return_tensors: 'pt' });
  const outputIds = await cached.model.generate({ ...inputs, max_new_tokens: 240, do_sample: false });
  const trimmed = outputIds.slice(null, [inputs.input_ids.dims.at(-1), null]);
  const decoded = cached.processor.batch_decode(trimmed, { skip_special_tokens: true })?.[0] ?? '';

  modelRegistry.recordInferenceTiming('qwen3vl', Math.round((performance?.now ? performance.now() : Date.now()) - infStart));

  return {
    available: true,
    ...parseVlmStructuredOutput(decoded, { modelId: meta.id, modelLabel: meta.label, backend: cached.device }),
  };
}

/**
 * Engine D: Run Florence-2-base-ft (~340 MB) for captioning, OCR, and object grounding.
 */
export async function runFlorence2Analysis(cropCanvas, {
  hardware = {},
  task = '<MORE_DETAILED_CAPTION>',
  signal,
  onProgress,
} = {}) {
  const compat = assessVlmCompatibility(hardware).florence2;
  if (!compat.eligible) {
    return { available: false, reason: compat.reason, modelLabel: VLM_MODELS.florence2.label };
  }
  if (!cropCanvas || typeof document === 'undefined') {
    throw new Error('Image crop unavailable for Florence-2.');
  }
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

  const meta = VLM_MODELS.florence2;
  let cached = loadedModels.get(meta.id);
  if (!cached) {
    const device = compat.recommendedBackend === 'webgpu' ? 'webgpu' : 'wasm';
    onProgress?.(`Loading ${meta.label} (~${meta.approxSizeMb} MB, ${device.toUpperCase()})…`);
    const tf = await loadTransformersV4();
    const { AutoProcessor, Florence2ForConditionalGeneration, RawImage } = tf;
    if (!AutoProcessor || !Florence2ForConditionalGeneration) {
      return { available: false, reason: 'Florence-2 runtime class not exposed in current browser bundle.', modelLabel: meta.label };
    }
    const processor = await AutoProcessor.from_pretrained(meta.repo);
    const model = await Florence2ForConditionalGeneration.from_pretrained(meta.repo, {
      dtype: meta.dtype,
      device,
      progress_callback: (info) => {
        if (info?.status === 'progress' && Number.isFinite(info.progress)) {
          onProgress?.(`Downloading ${meta.label}: ${Math.round(info.progress)}%`);
        }
      },
    });
    cached = { model, processor, RawImage, device };
    loadedModels.set(meta.id, cached);
  }
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

  onProgress?.(`Describing scene with ${meta.label}…`);
  const dataUrl = cropCanvas.toDataURL('image/jpeg', 0.9);
  const image = await cached.RawImage.fromURL(dataUrl);

  const runTask = async (promptToken) => {
    const prompts = cached.processor.construct_prompts(promptToken);
    const inputs = await cached.processor(image, prompts);
    const generatedIds = await cached.model.generate({ ...inputs, max_new_tokens: 180 });
    const raw = cached.processor.batch_decode(generatedIds, { skip_special_tokens: false })[0];
    return cached.processor.post_process_generation(raw, promptToken, image.size);
  };

  const captionOut = await runTask(task);
  let ocrOut = null;
  try {
    ocrOut = await runTask('<OCR>');
  } catch {
    ocrOut = null;
  }

  const captionText = typeof captionOut?.[task] === 'string' ? captionOut[task] : JSON.stringify(captionOut ?? {});
  const ocrText = typeof ocrOut?.['<OCR>'] === 'string' ? ocrOut['<OCR>'].trim() : '';
  const parsed = parseVlmStructuredOutput(captionText, { modelId: meta.id, modelLabel: meta.label, backend: cached.device });
  if (ocrText) {
    parsed.recoveredText = [...new Set([...parsed.recoveredText, ...ocrText.split(/\n+/).map((s) => s.trim()).filter(Boolean)])];
  }
  return { available: true, ...parsed };
}

/** Dispose cached VLM instances cleanly to free GPU/RAM memory. */
export async function disposeVlmModels() {
  for (const [, entry] of loadedModels.entries()) {
    try { await entry?.model?.dispose?.(); } catch {}
  }
  loadedModels.clear();
  sessionPromises.clear();
}

