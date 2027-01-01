// Repeatable Visual Intelligence Benchmark & Regression Suite.
// Tests all core upgrades deterministically in Node (zero network flakiness, zero fake WebGPU claims):
//   1. Source-image pipeline (equirectangular seam wrap, DPR scaling, HD selection, dark LED profile)
//   2. PaddleOCR PP-OCRv6 normalization & multi-line reading-order grouping (Ally billboard)
//   3. Cross-engine OCR fusion & failure recovery (CLUBHOUSE artifact fix, disagreement flagging, VLM fallback)
//   4. Qwen3-VL-2B & Florence-2 hardware gating & structured response parsing
//   5. Expanded Mapillary detections taxonomy + privacy exclusions
//   6. Vehicle engine: Uber separation, rear-facing car honesty, van/bus distinction
//   7. Global place search & timeout resilience across all 7 benchmark queries
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  detectHardwareProfile,
  fuseEngineOutputs,
  fuseOcrEngines,
  runMultiModelOrchestration,
} from '../src/ai-orchestrator.js';
import { buildContextAwareQueries, buildContextualEvidenceGraph } from '../src/context-graph.js';
import { classifyDetectionLabel } from '../src/detections.js';
import {
  analyzeColorLogoHints,
  computeEquirectangularCropSegments,
  computeViewportCropRect,
  recommendPreprocessingProfile,
  selectBestImageSource,
} from '../src/image-pipeline.js';
import { extractTextEntities } from '../src/ocr.js';
import {
  PADDLE_MODEL_TIERS,
  normalizePaddleOcrResult,
  selectPaddleModelTier,
} from '../src/paddle-ocr.js';
import { autocompleteDestinations, searchDestination } from '../src/places.js';
import { buildStructuredVehicleResearch } from '../src/vehicle-engine.js';
import { assessVlmCompatibility, parseVlmStructuredOutput } from '../src/vlm-engine.js';

test('Image pipeline: equirectangular seam-wrap stitching & DPR crop mapping', () => {
  const seam = computeEquirectangularCropSegments(
    { minX: 0.94, maxX: 0.08, minY: 0.3, maxY: 0.65, wrapsSeam: true },
    4096,
    2048,
  );
  assert.equal(seam.wrapsSeam, true);
  assert.equal(seam.segments.length, 2);
  assert.equal(seam.segments[0].dx, 0);
  assert.equal(seam.segments[1].dx, seam.segments[0].sw);
  assert.equal(seam.totalWidth, seam.segments[0].sw + seam.segments[1].sw);

  const dpr = computeViewportCropRect(
    { minX: 100, minY: 50, maxX: 300, maxY: 150 },
    { cssWidth: 1000, cssHeight: 500, backingWidth: 2000, backingHeight: 1000 },
  );
  assert.equal(dpr.sx, 200);
  assert.equal(dpr.sy, 100);
  assert.equal(dpr.sw, 400);
  assert.equal(dpr.sh, 200);
});

test('Image pipeline: chooses native HD source for panoramas when crop density is sufficient', () => {
  const pick = selectBestImageSource({
    highResAvailable: true,
    highResWidth: 4096,
    highResHeight: 2048,
    viewportCanvasWidth: 1280,
    viewportCanvasHeight: 720,
    selectionBasicBbox: { minX: 0.2, maxX: 0.45, minY: 0.25, maxY: 0.55, wrapsSeam: false },
    selectionScreenBbox: { minX: 200, minY: 150, maxX: 700, maxY: 450, width: 500, height: 300 },
    isPano: true,
  });
  assert.equal(pick.usedHighRes, true);
  assert.equal(pick.sourceKind, 'original');
});

test('Image pipeline: dark glowing LED billboard recommends original-color first + invert-grayscale', () => {
  // 20x20 synthetic dark black background with bright white/neon letters.
  const rgba = new Uint8ClampedArray(20 * 20 * 4);
  for (let i = 0; i < 20 * 20; i += 1) {
    const bright = i % 10 === 0;
    rgba[i * 4] = bright ? 245 : 12;
    rgba[i * 4 + 1] = bright ? 80 : 12;
    rgba[i * 4 + 2] = bright ? 220 : 16;
    rgba[i * 4 + 3] = 255;
  }
  const prof = recommendPreprocessingProfile(rgba, 20, 20);
  assert.equal(prof.isDarkBackground, true);
  assert.equal(prof.recommendedModes[0], 'original-color');
  assert.ok(prof.recommendedModes.includes('invert-grayscale'));

  const colorHint = analyzeColorLogoHints({
    sampleCount: 100,
    chromaRatio: 0.6,
    lumBins: [0.7, 0.2, 0.1],
    hueBins: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.8, 0.2],
    dominantColor: 'rgb(160, 40, 210)',
  });
  assert.equal(colorHint.dominantHueName, 'violet');
  assert.equal(colorHint.tone, 'dark');
});

test('Benchmark: Ally advertisement — PaddleOCR PP-OCRv6 reading order + banking campaign context', () => {
  assert.equal(selectPaddleModelTier({ tier: 'low', memoryGb: 2 }).id, PADDLE_MODEL_TIERS.tiny.id);
  assert.equal(selectPaddleModelTier({ tier: 'balanced', memoryGb: 4 }).id, PADDLE_MODEL_TIERS.small.id);

  // Deliberately pass out-of-order boxes to verify reading-order sorting.
  const rawPaddle = [{
    image: { width: 800, height: 400 },
    items: [
      { poly: [[20, 220], [520, 220], [520, 270], [20, 270]], text: 'Start a new year with a bank that puts you first', score: 0.91 },
      { poly: [[20, 20], [180, 20], [180, 90], [20, 90]], text: 'ally', score: 0.96 },
      { poly: [[20, 110], [340, 110], [340, 170], [20, 170]], text: 'DO IT RIGHT', score: 0.94 },
    ],
    runtime: { requestedBackend: 'auto', detProvider: 'webgpu', recProvider: 'webgpu', webgpuAvailable: true },
    metrics: { detMs: 42, recMs: 65, totalMs: 107 },
  }];
  const normalized = normalizePaddleOcrResult(rawPaddle, { modelTier: PADDLE_MODEL_TIERS.small });
  assert.equal(normalized.ok, true);
  assert.equal(normalized.engine, 'paddleocr-pp-ocrv6');
  assert.equal(normalized.cleanLines[0].toLowerCase(), 'ally');
  assert.equal(normalized.cleanLines[1], 'DO IT RIGHT');
  assert.match(normalized.cleanLines[2], /bank/i);

  const graph = buildContextualEvidenceGraph({
    coreText: 'ally\nDO IT RIGHT',
    expandedText: 'ally\nDO IT RIGHT\nStart a new year with a bank that puts you first',
    coreEntities: normalized.entities,
    detections: [{ group: 'billboard', label: 'Billboard' }],
  });
  assert.equal(graph.intent.code, 'financial-campaign');
  const queries = buildContextAwareQueries(graph, { locationName: 'Times Square, NYC' });
  assert.ok(queries.some((q) => /ally/i.test(q.query) && /bank/i.test(q.query)));
});

test('Benchmark: CLUBHOUSE sign — cross-engine fusion removes RECLUBHOUSE border artifact', () => {
  const paddle = normalizePaddleOcrResult([{
    items: [{ poly: [[10, 10], [220, 10], [220, 60], [10, 60]], text: 'CLUBHOUSE', score: 0.93 }],
  }]);
  const tesseract = {
    ok: true,
    rawText: 'RECLUBHOUSE',
    cleanLines: ['RECLUBHOUSE'],
    possibleLines: [],
    confidence: 95, // Higher raw confidence on edge-merged artifact must NOT beat clean corroborated token!
    entities: extractTextEntities('RECLUBHOUSE'),
    passSummaries: [{ passName: 'contrast-1x', confidence: 95, length: 11 }],
  };
  const fused = fuseOcrEngines({ paddle, tesseract });
  assert.equal(fused.cleanLines[0], 'CLUBHOUSE');
  assert.equal(fused.engine, 'fused:paddle+tesseract');
  assert.ok(!fused.cleanLines.includes('RECLUBHOUSE'));
});

test('Cross-engine fusion: disagreement flags needsRecovery, failure fallback isolates cleanly', async () => {
  const paddle = normalizePaddleOcrResult([{
    items: [{ poly: [[0, 0], [100, 0], [100, 40], [0, 40]], text: 'SOLARIS', score: 0.55 }],
  }]);
  const tesseract = {
    ok: true,
    rawText: 'POLARIS',
    cleanLines: ['POLARIS'],
    possibleLines: [],
    confidence: 52,
    entities: extractTextEntities('POLARIS'),
    passSummaries: [{ passName: 'contrast-1x', confidence: 52, length: 7 }],
  };
  const disagreed = fuseOcrEngines({ paddle, tesseract });
  assert.equal(disagreed.enginesAgreed, false);
  assert.equal(disagreed.needsRecovery, true);
  assert.ok(disagreed.disagreementTokens.includes('SOLARIS'));
  assert.ok(disagreed.disagreementTokens.includes('POLARIS'));

  // Simulate PaddleOCR failing while Tesseract succeeds & Qwen3-VL unavailable.
  const orch = await runMultiModelOrchestration({
    hardware: detectHardwareProfile({ hardwareConcurrency: 4, deviceMemory: 4 }),
    engines: [
      { id: 'paddleOcr', label: 'PaddleOCR', enabled: true, run: async () => { throw new Error('CDN blocked'); } },
      { id: 'tesseractOcr', label: 'Tesseract.js', enabled: true, run: async () => tesseract },
      { id: 'detections', label: 'Detections', enabled: true, run: async () => [{ group: 'sign', label: 'Shop Sign' }] },
      { id: 'qwen3vl', label: 'Qwen3-VL', enabled: false, skipReason: 'No WebGPU' },
    ],
  });
  const fused = fuseEngineOutputs(orch);
  assert.equal(fused.ocr.ok, true);
  assert.equal(fused.ocr.cleanLines[0], 'POLARIS');
  assert.equal(fused.partialFailure, true);
  assert.equal(fused.detections.length, 1);

  // VLM-only recovery stays honestly unverified (52%).
  const vlmOnly = fuseOcrEngines({ paddle: null, tesseract: null, vlmText: ['GRAND CAFE'] });
  assert.equal(vlmOnly.engine, 'vlm-recovery');
  assert.equal(vlmOnly.confidence, 52);
  assert.equal(vlmOnly.confidenceLabel, 'unverified');
});

test('VLM compatibility gating & structured parsing (Qwen3-VL-2B & Florence-2)', () => {
  const lowCompat = assessVlmCompatibility({ hasWebGpu: false, memoryGb: 2 });
  assert.equal(lowCompat.qwen3vl.eligible, false);
  assert.equal(lowCompat.florence2.eligible, false);

  const highCompat = assessVlmCompatibility({ hasWebGpu: true, memoryGb: 8 });
  assert.equal(highCompat.qwen3vl.eligible, true);
  assert.equal(highCompat.florence2.eligible, true);

  const parsedJson = parseVlmStructuredOutput(
    '```json\n{"category":"Vehicle","caption":"Rear view of a dark sedan","vehicleClass":"Sedan","vehicleCues":["tail lights","rear bumper"],"visibleText":["Uber"],"uncertainty":["No badge visible"]}\n```',
    { modelId: 'qwen3vl', modelLabel: 'Qwen3-VL-2B-Instruct', backend: 'webgpu' },
  );
  assert.equal(parsedJson.vehicleClass, 'Sedan');
  assert.ok(parsedJson.vehicleCues.includes('tail lights'));
  assert.ok(parsedJson.recoveredText.includes('Uber'));
});

test('Benchmark: Vehicles — Uber separation, rear-facing car honesty, van/bus taxonomy', () => {
  // Uber vehicle: operator != manufacturer.
  const uber = buildStructuredVehicleResearch({
    detections: [{ group: 'vehicle', label: 'Car' }],
    ocrText: 'Uber\nToyota Camry',
    ocrEntities: extractTextEntities('Uber\nToyota Camry'),
  });
  assert.equal(uber.operator?.name, 'Uber');
  assert.equal(uber.manufacturer, 'Toyota');
  assert.equal(uber.model, 'Camry');

  // Rear-facing car without visible badge: honest uncertainty + rear cues preserved.
  const rear = buildStructuredVehicleResearch({
    detections: [{ group: 'vehicle', label: 'Car' }],
    ocrText: '',
    vlmCues: ['tail lights', 'rear bumper', 'rear window'],
  });
  assert.equal(rear.isRearFacing, true);
  assert.equal(rear.manufacturer, null);
  assert.ok(rear.alternatives.some((a) => /rear-facing cues/i.test(a)));

  // Expanded Mapillary detections distinguish van, bus, pickup, ads, and strictly exclude people/plates.
  assert.equal(classifyDetectionLabel('object--vehicle--van')?.label, 'Van');
  assert.equal(classifyDetectionLabel('object--vehicle--bus')?.label, 'Bus');
  assert.equal(classifyDetectionLabel('object--vehicle--pickup')?.label, 'Pickup truck');
  assert.equal(classifyDetectionLabel('object--sign--advertisement')?.group, 'billboard');
  assert.equal(classifyDetectionLabel('human--person--individual'), null);
  assert.equal(classifyDetectionLabel('object--vehicle--license-plate'), null);
});

test('Benchmark: Global search covers all 7 required queries & handles provider fallback cleanly', async () => {
  const mockPhoton = async (url) => {
    const q = new URL(String(url)).searchParams.get('q') || '';
    return {
      ok: true,
      async json() {
        return {
          features: [{
            geometry: { coordinates: [32.65, 0.34] },
            properties: { name: q, city: 'Kampala', country: /great wall/i.test(q) ? 'China' : 'Uganda', osm_type: 'way', osm_id: 123, osm_value: 'attraction' },
          }],
        };
      },
    };
  };

  for (const q of [
    'Junction Mall Kireka',
    'SPENA',
    'ChatGPT',
    'Bank of Uganda',
    'Serena Hotel',
    'Great Wall of China',
    'Uganda Stadium',
  ]) {
    const res = await autocompleteDestinations(q, { fetchFn: mockPhoton });
    assert.ok(res.results.length >= 1, `Expected results for "${q}"`);
    assert.ok(res.source !== 'error', `Unexpected error source for "${q}"`);
  }

  // Verify ChatGPT separates product/company cleanly (never invents fake coordinates!).
  const chatgpt = await autocompleteDestinations('ChatGPT', { fetchFn: mockPhoton });
  assert.ok(chatgpt.results.some((r) => r.resultType === 'product' && r.companyName === 'OpenAI'));

  // Verify SPENA resolves abbreviation notice.
  const spena = await autocompleteDestinations('SPENA', { fetchFn: mockPhoton });
  assert.match(spena.notice || '', /St\. Peter's Secondary School Naalya/i);

  // Verify Nominatim fallback completes cleanly under timeout failure (never hangs!).
  const failingFetch = async () => { throw new Error('Network down'); };
  await assert.rejects(() => searchDestination('Nonexistent Place 99999', { fetchFn: failingFetch }), /temporarily unavailable|timed out/i);
});
