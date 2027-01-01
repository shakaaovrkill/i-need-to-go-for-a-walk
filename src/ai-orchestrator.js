// Multi-Model AI Orchestration Manager.
// Coordinates independent recognition engines with hardware-aware concurrency,
// lazy loading, graceful per-engine failure isolation, and evidence-preserving result fusion.
//
// IMPORTANT ARCHITECTURE NOTE:
//   - Transformers.js is an INFERENCE LIBRARY, not a model.
//   - Google AI Studio's coding model is strictly build-time and NOT part of the app runtime.
//   - Engines run in parallel via Promise.allSettled() where hardware allows:
//       ENGINE A: OCR (Tesseract.js@5 multi-scale local Web Worker)
//       ENGINE B: Visual Understanding (lazy opt-in Transformers.js v3: WebGPU -> WASM fallback)
//       ENGINE C: Specialised Recognition (Mapillary semantic detections, jsQR, Vehicle Engine)
//       ENGINE D: Optional Hosted VLM adapter hook (disabled by default; zero paid API keys)
//   - Never averages unrelated confidence scores across models!
import { classifyConfidence, extractTextEntities, formatCleanOcrLines, resolveCleanTokenFromPasses } from './ocr.js';

/** Detect rough device tier so low-spec laptops stay smooth and responsive. */
export function detectHardwareProfile(nav = globalThis.navigator) {
  const cores = Number(nav?.hardwareConcurrency) || 4;
  const memoryGb = Number(nav?.deviceMemory) || 4;
  const hasWebGpu = Boolean(nav?.gpu);

  let tier = 'balanced';
  let maxParallelEngines = 2;
  let autoLoadVisionModel = false;

  if (hasWebGpu && cores >= 8 && memoryGb >= 8) {
    tier = 'high';
    maxParallelEngines = 4;
    autoLoadVisionModel = false; // Still opt-in by default so zero surprise downloads!
  } else if (cores <= 2 || memoryGb <= 2) {
    tier = 'low';
    maxParallelEngines = 1;
    autoLoadVisionModel = false;
  }

  return {
    tier,
    cores,
    memoryGb,
    hasWebGpu,
    maxParallelEngines,
    autoLoadVisionModel,
    backendPreference: hasWebGpu ? 'webgpu' : 'wasm',
  };
}

/** Run async task thunks with a bounded concurrency limit (never hangs or overwhelms modest CPUs). */
async function runWithConcurrency(tasks, limit, signal) {
  const results = new Array(tasks.length);
  let nextIdx = 0;

  async function worker() {
    while (nextIdx < tasks.length) {
      if (signal?.aborted) {
        const err = new DOMException('Aborted', 'AbortError');
        throw err;
      }
      const idx = nextIdx;
      nextIdx += 1;
      const task = tasks[idx];
      const startedAt = Date.now();
      try {
        const value = await task.run();
        results[idx] = {
          id: task.id,
          label: task.label,
          status: 'fulfilled',
          value,
          error: null,
          durationMs: Date.now() - startedAt,
        };
      } catch (err) {
        if (err?.name === 'AbortError') throw err;
        results[idx] = {
          id: task.id,
          label: task.label,
          status: 'rejected',
          value: null,
          error: err?.message || String(err),
          durationMs: Date.now() - startedAt,
        };
      }
    }
  }

  const count = Math.max(1, Math.min(limit, tasks.length));
  await Promise.all(Array.from({ length: count }, () => worker()));
  return results;
}

/**
 * Orchestrate independent recognition engines in parallel (respecting hardware concurrency).
 * Guarantees that if ANY single engine fails (e.g., offline CDN or disabled model),
 * all other engines continue and return intact evidence.
 */
export async function runMultiModelOrchestration({
  engines = [],
  hardware = detectHardwareProfile(),
  signal,
  onEngineEvent,
} = {}) {
  const activeEngines = engines.filter((e) => e && e.enabled !== false && typeof e.run === 'function');
  const skippedEngines = engines
    .filter((e) => e && e.enabled === false)
    .map((e) => ({ id: e.id, label: e.label, status: 'skipped', value: null, error: e.skipReason || 'Disabled', durationMs: 0 }));

  const wrapped = activeEngines.map((eng) => ({
    id: eng.id,
    label: eng.label,
    run: async () => {
      onEngineEvent?.({ type: 'start', id: eng.id, label: eng.label });
      const res = await eng.run();
      onEngineEvent?.({ type: 'done', id: eng.id, label: eng.label });
      return res;
    },
  }));

  const settled = await runWithConcurrency(wrapped, hardware.maxParallelEngines, signal);
  const byId = {};
  const failed = [];
  const succeeded = [];

  for (const item of [...settled, ...skippedEngines]) {
    byId[item.id] = item;
    if (item.status === 'rejected') failed.push({ id: item.id, label: item.label, error: item.error });
    else if (item.status === 'fulfilled') succeeded.push({ id: item.id, label: item.label, durationMs: item.durationMs });
  }

  return {
    hardware,
    byId,
    results: [...settled, ...skippedEngines],
    succeeded,
    failed,
    partialFailure: failed.length > 0 && succeeded.length > 0,
    allFailed: failed.length > 0 && succeeded.length === 0,
  };
}

function tokenSetOf(text = '') {
  return new Set(
    String(text ?? '')
      .toUpperCase()
      .split(/[^A-Z0-9.]+/)
      .filter((w) => w.length >= 3),
  );
}

/**
 * Pure evidence-preserving cross-engine OCR fusion (PaddleOCR PP-OCRv6 + Tesseract.js + optional VLM text).
 * Rules:
 *   - NEVER blindly averages unrelated confidence scores across different model families.
 *   - Compares token agreement and flags disagreements honestly (`needsRecovery`).
 *   - Resolves border-merged artifacts (e.g., "RECLUBHOUSE" vs clean corroborated "CLUBHOUSE").
 *   - Preserves valid URLs/emails/phones found by ANY engine.
 */
export function fuseOcrEngines({ paddle = null, tesseract = null, vlmText = [] } = {}) {
  const sources = [];
  if (paddle && paddle.ok !== false && typeof paddle.rawText === 'string') sources.push({ id: 'paddle', label: paddle.modelTier || 'PaddleOCR PP-OCRv6', data: paddle });
  if (tesseract && tesseract.ok !== false && typeof tesseract.rawText === 'string') sources.push({ id: 'tesseract', label: 'Tesseract.js', data: tesseract });

  const vlmLines = Array.isArray(vlmText) ? vlmText.map((l) => String(l ?? '').trim()).filter((l) => l.length >= 2) : [];
  if (!sources.length && !vlmLines.length) {
    return {
      ok: false,
      engine: 'none',
      rawText: '',
      cleanLines: [],
      possibleLines: [],
      confidence: 0,
      confidenceLabel: 'unverified',
      words: [],
      entities: extractTextEntities(''),
      bestPass: 'none',
      agreementScore: 0,
      enginesAgreed: false,
      disagreementTokens: [],
      needsRecovery: true,
      passSummaries: [],
      uncertainTokens: [],
      diagnostics: { engine: 'none', agreementScore: 0, needsRecovery: true, enginesCompared: [] },
    };
  }

  // If only VLM recovered text lines (e.g., both OCR engines failed on heavily stylized ad).
  if (!sources.length) {
    const joined = vlmLines.join('\n');
    return {
      ok: true,
      engine: 'vlm-recovery',
      rawText: joined,
      cleanLines: vlmLines.slice(0, 8),
      possibleLines: [],
      confidence: 52, // Honest conservative label for generative text recovery without OCR corroboration.
      confidenceLabel: 'unverified',
      words: [],
      entities: extractTextEntities(joined),
      bestPass: 'vlm-recovery',
      agreementScore: 0.5,
      enginesAgreed: false,
      disagreementTokens: [],
      needsRecovery: false,
      passSummaries: [{ passName: 'vlm-recovery', confidence: 52, length: joined.length }],
      uncertainTokens: [],
      diagnostics: { engine: 'vlm-recovery', agreementScore: 0.5, needsRecovery: false, enginesCompared: ['vlm'] },
    };
  }

  const allSets = sources.map((s) => tokenSetOf(s.data.rawText));
  if (vlmLines.length) allSets.push(tokenSetOf(vlmLines.join(' ')));

  const tokenVotes = new Map();
  for (const set of allSets) {
    for (const tok of set) tokenVotes.set(tok, (tokenVotes.get(tok) ?? 0) + 1);
  }

  // Score each OCR engine fairly: favor PP-OCRv6 for scene-text robustness,
  // reward corroborated clean tokens & URLs, penalize border-merged wrapper artifacts.
  const ranked = sources.map((s, idx) => {
    const toks = [...allSets[idx]];
    const cleanLen = String(s.data.rawText || '').replace(/[^A-Za-z0-9]/g, '').length;
    const corrob = toks.filter((t) => (tokenVotes.get(t) ?? 0) >= 2).length;
    const hasWrapper = toks.some((t) => {
      const resolved = resolveCleanTokenFromPasses(t, allSets);
      return resolved !== t && (tokenVotes.get(resolved) ?? 0) >= 1;
    });
    const engineBias = s.id === 'paddle' ? 8 : 0;
    const urlBonus = (s.data.entities?.urls?.length ?? 0) * 12;
    const score = (cleanLen >= 3 ? (s.data.confidence ?? 0) * 0.8 : 0)
      + engineBias
      + corrob * 12
      + urlBonus
      + Math.min(14, cleanLen * 0.25)
      - (hasWrapper ? 18 : 0);
    return { ...s, score, toks };
  }).sort((a, b) => b.score - a.score);

  const primary = ranked[0];
  const secondary = ranked[1] ?? null;

  // Compute cross-engine agreement honestly.
  let agreementScore = 1;
  let disagreementTokens = [];
  if (secondary) {
    const setA = tokenSetOf(primary.data.rawText);
    const setB = tokenSetOf(secondary.data.rawText);
    const union = new Set([...setA, ...setB]);
    const inter = [...setA].filter((t) => setB.has(t));
    agreementScore = union.size ? Math.round((inter.length / union.size) * 100) / 100 : 0;
    disagreementTokens = [...union].filter((t) => !(setA.has(t) && setB.has(t))).slice(0, 10);
  } else {
    agreementScore = primary.data.agreementScore ?? (primary.data.confidence >= 70 ? 0.8 : 0.45);
  }

  // Merge clean lines from primary, rescuing unique corroborated lines or clean artifact fixes.
  const primaryFormatted = formatCleanOcrLines(primary.data.originalRawText || primary.data.rawText, {
    agreementScore,
    confidence: primary.data.confidence ?? 0,
    uncertainTokens: disagreementTokens,
    passTokenSets: allSets,
  });

  const mergedClean = [...(primary.data.cleanLines?.length ? primary.data.cleanLines : primaryFormatted.cleanLines)];
  // Replace border-merged artifact tokens (e.g. RECLUBHOUSE -> CLUBHOUSE) across mergedClean.
  const cleanedLines = mergedClean.map((line) => line
    .split(/\s+/)
    .map((w) => {
      const resolved = resolveCleanTokenFromPasses(w, allSets);
      return resolved && resolved.length >= 4 && w.toUpperCase().replace(/[^A-Z0-9.'&-]/g, '') !== resolved
        ? resolved
        : w;
    })
    .join(' '));

  // Rescue corroborated multi-char words from secondary or VLM recovery that primary missed.
  const existingUpper = cleanedLines.join(' ').toUpperCase();
  for (const [tok, votes] of tokenVotes.entries()) {
    if (tok.length >= 4 && votes >= 2 && !existingUpper.includes(tok)) {
      cleanedLines.push(tok);
    }
  }
  const possibleLines = [...new Set([
    ...(primary.data.possibleLines ?? []),
    ...(secondary?.data?.cleanLines?.filter((l) => !cleanedLines.some((c) => c.toUpperCase().includes(l.toUpperCase()))) ?? []).slice(0, 3),
    ...vlmLines.filter((l) => !cleanedLines.some((c) => c.toUpperCase().includes(l.toUpperCase()))).slice(0, 3),
  ])].slice(0, 6);

  // Merge extracted entities (URLs, phones, emails, socials) across ALL engines.
  const combinedEntityText = [
    ...cleanedLines,
    primary.data.rawText,
    secondary?.data?.rawText || '',
    ...vlmLines,
  ].join('\n');
  const mergedEntities = extractTextEntities(combinedEntityText);
  const urlMap = new Map();
  for (const u of [
    ...(primary.data.entities?.urls ?? []),
    ...(secondary?.data?.entities?.urls ?? []),
    ...(mergedEntities.urls ?? []),
  ]) {
    if (!urlMap.has(u.url)) urlMap.set(u.url, u);
  }
  mergedEntities.urls = [...urlMap.values()];

  const primaryConf = Math.round(primary.data.confidence ?? 0);
  const enginesAgreed = Boolean(secondary) && agreementScore >= 0.5;
  const needsRecovery = primaryConf < 60
    || cleanedLines.join('').replace(/[^A-Za-z0-9]/g, '').length < 4
    || (Boolean(secondary) && agreementScore < 0.35);

  const passSummaries = [
    ...(primary.data.passSummaries ?? [{ passName: primary.label, confidence: primaryConf, length: primary.data.rawText.length }]),
    ...(secondary ? (secondary.data.passSummaries ?? [{ passName: secondary.label, confidence: Math.round(secondary.data.confidence ?? 0), length: secondary.data.rawText.length }]) : []),
  ];

  return {
    ok: true,
    engine: secondary ? `fused:${primary.id}+${secondary.id}` : primary.id,
    modelTier: primary.data.modelTier || primary.label,
    rawText: cleanedLines.join('\n') || primary.data.rawText,
    originalRawText: primary.data.originalRawText || primary.data.rawText,
    cleanLines: cleanedLines.slice(0, 10),
    possibleLines,
    // Keep primary engine's own calibrated score — NEVER average unrelated model confidences!
    confidence: primaryConf,
    confidenceLabel: classifyConfidence(primaryConf),
    words: primary.data.words ?? [],
    boxes: primary.data.boxes ?? [],
    entities: mergedEntities,
    bestPass: primary.data.bestPass || primary.label,
    agreementScore,
    enginesAgreed,
    disagreementTokens,
    needsRecovery,
    passSummaries,
    uncertainTokens: disagreementTokens.slice(0, 8),
    quality: primary.data.quality || secondary?.data?.quality || null,
    skewDeg: secondary?.data?.skewDeg ?? primary.data.skewDeg ?? 0,
    diagnostics: {
      engine: secondary ? `fused:${primary.id}+${secondary.id}` : primary.id,
      modelTier: primary.data.modelTier || primary.label,
      bestPass: primary.data.bestPass || primary.label,
      rawConfidence: primaryConf,
      agreementScore,
      enginesAgreed,
      needsRecovery,
      enginesCompared: ranked.map((r) => ({ id: r.id, label: r.label, confidence: Math.round(r.data.confidence ?? 0), chars: r.data.rawText.length })),
      disagreementTokens,
      passSummaries,
      uncertainTokens: disagreementTokens.slice(0, 8),
      cropWidth: primary.data.diagnostics?.cropWidth || secondary?.data?.diagnostics?.cropWidth || null,
      cropHeight: primary.data.diagnostics?.cropHeight || secondary?.data?.diagnostics?.cropHeight || null,
      sharpness: secondary?.data?.diagnostics?.sharpness ?? primary.data.diagnostics?.sharpness ?? null,
      detProvider: paddle?.runtime?.detProvider || null,
      recProvider: paddle?.runtime?.recProvider || null,
      totalMs: paddle?.metrics?.totalMs ?? null,
    },
  };
}

/**
 * Fuse outputs from independent engines A–F while strictly PRESERVING individual findings
 * and NEVER averaging unrelated confidence numbers (OCR != object != entity != source).
 */
export function fuseEngineOutputs(orchestration) {
  const byId = orchestration?.byId ?? {};
  const paddleOcr = byId.paddleOcr?.status === 'fulfilled' ? byId.paddleOcr.value : null;
  const tesseractOcr = (byId.tesseractOcr?.status === 'fulfilled' ? byId.tesseractOcr.value : null)
    || (byId.ocr?.status === 'fulfilled' ? byId.ocr.value : null);
  const qr = byId.qr?.status === 'fulfilled' ? (byId.qr.value ?? []) : [];
  const detections = byId.detections?.status === 'fulfilled' ? (byId.detections.value ?? []) : [];
  const qwen = byId.qwen3vl?.status === 'fulfilled' && byId.qwen3vl.value?.available ? byId.qwen3vl.value : null;
  const florence = byId.florence2?.status === 'fulfilled' && byId.florence2.value?.available ? byId.florence2.value : null;
  const legacyVision = byId.vision?.status === 'fulfilled' ? byId.vision.value : null;
  const hostedVlm = byId.hostedVlm?.status === 'fulfilled' ? byId.hostedVlm.value : null;

  const activeVlm = qwen || florence || hostedVlm || null;
  const vlmText = [
    ...(qwen?.recoveredText ?? []),
    ...(florence?.recoveredText ?? []),
  ];

  const ocr = (paddleOcr || tesseractOcr || vlmText.length)
    ? fuseOcrEngines({ paddle: paddleOcr, tesseract: tesseractOcr, vlmText })
    : null;

  const visionLabels = [
    ...(qwen?.sceneLabels ?? []),
    ...(qwen?.vehicleCues ?? []),
    ...(florence?.sceneLabels ?? []),
    ...(Array.isArray(legacyVision?.predictions) ? legacyVision.predictions.map((p) => String(p.label ?? '')) : []),
  ].filter(Boolean);

  return {
    ocr,
    paddleOcr,
    tesseractOcr,
    qrCodes: qr,
    detections,
    vision: activeVlm || legacyVision,
    vlm: activeVlm,
    visionLabels: [...new Set(visionLabels)],
    hostedVlm,
    engineStatus: orchestration?.results?.map((r) => ({
      id: r.id,
      label: r.label,
      status: r.status,
      durationMs: r.durationMs,
      error: r.error,
    })) ?? [],
    failedEngines: orchestration?.failed ?? [],
    partialFailure: Boolean(orchestration?.partialFailure),
    hardwareTier: orchestration?.hardware?.tier ?? 'balanced',
    backendPreference: orchestration?.hardware?.backendPreference ?? 'wasm',
  };
}
