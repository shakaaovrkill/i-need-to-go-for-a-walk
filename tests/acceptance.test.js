import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildContextAwareQueries,
  buildContextualEvidenceGraph,
  computePaletteSignature,
  computeSeparatedConfidence,
  detectIncompleteSelection,
  domainMatchesText,
  paletteSimilarity,
  verifyResultAgainstEvidence,
} from '../src/context-graph.js';
import { ExplorationZone } from '../src/exploration-zone.js';
import { ahead } from '../src/geo.js';
import { rankViewpointsForTarget } from '../src/imagery.js';
import {
  applyAdaptiveThreshold,
  applyUnsharpMask,
  assessCropQuality,
  computeExpandedScanRegions,
  extractTextEntities,
  reconcileOcrPasses,
} from '../src/ocr.js';
import {
  autocompleteDestinations,
  classifyPlaceTier,
  getSortedNearbyPlaces,
  parseAndAssociatePlaces,
  parseLocationQuery,
} from '../src/places.js';
import { clusterMinimapPlaces } from '../src/radar.js';

// Helper: solid color RGBA buffer for palette similarity tests.
function solidRgba(r, g, b, count = 40) {
  const arr = new Uint8ClampedArray(count * 4);
  for (let i = 0; i < count; i += 1) {
    arr[i * 4] = r;
    arr[i * 4 + 1] = g;
    arr[i * 4 + 2] = b;
    arr[i * 4 + 3] = 255;
  }
  return arr;
}

test('ACCEPTANCE 1: ARIZONA billboard links slogan + related RediscoverAZ.com ad, builds specific query, rejects bare Arizona, and separates OCR vs entity confidence', () => {
  const regions = computeExpandedScanRegions({ minX: 400, minY: 280, maxX: 700, maxY: 360, width: 300, height: 80 }, 'expanded', 1280, 720);
  assert.ok(regions.expanded.width > regions.core.width);
  assert.ok(regions.bands.some((b) => b.position === 'above'));
  assert.ok(regions.bands.some((b) => b.position === 'below'));

  const desertOrange = computePaletteSignature(solidRgba(214, 108, 42));
  const matchingUpper = computePaletteSignature(solidRgba(218, 112, 46));
  const unrelatedGreen = computePaletteSignature(solidRgba(24, 165, 62));

  assert.ok(paletteSimilarity(desertOrange, matchingUpper) > 0.9);
  assert.ok(paletteSimilarity(desertOrange, unrelatedGreen) < 0.45);
  assert.equal(domainMatchesText('RediscoverAZ.com', 'ARIZONA GRAND CANYON STATE').matched, true);

  const graph = buildContextualEvidenceGraph({
    coreText: 'ARIZONA',
    expandedText: 'RediscoverAZ.com\nARIZONA\nGRAND CANYON STATE',
    coreEntities: extractTextEntities('ARIZONA'),
    expandedEntities: extractTextEntities('RediscoverAZ.com\nARIZONA\nGRAND CANYON STATE'),
    corePalette: desertOrange,
    surroundingBands: [
      {
        id: 'band-above',
        position: 'above',
        text: 'RediscoverAZ.com',
        entities: extractTextEntities('RediscoverAZ.com'),
        palette: matchingUpper,
      },
      {
        id: 'band-left',
        position: 'left',
        text: '24H CAR WASH',
        entities: extractTextEntities('24H CAR WASH'),
        palette: unrelatedGreen,
      },
    ],
    detections: [{ group: 'billboard', label: 'Billboard' }],
  });

  assert.equal(graph.intent.code, 'tourism-campaign');
  assert.equal(graph.acceptedRelated.length, 1);
  assert.equal(graph.acceptedRelated[0].position, 'above');
  assert.equal(graph.unrelatedFilteredOut, 1);
  assert.ok(graph.didYouMean?.label.includes('tourism advertisement'));
  assert.ok(graph.didYouMean?.label.toLowerCase().includes('rediscoveraz.com'));

  const queries = buildContextAwareQueries(graph);
  assert.ok(queries.length >= 1);
  assert.ok(queries[0].query.toLowerCase().includes('rediscoveraz.com'));
  assert.ok(queries[0].query.toLowerCase().includes('grand canyon state'));
  assert.notEqual(queries[0].query.trim().toLowerCase(), 'arizona');

  // Verify generic Wikipedia "Arizona" page is REJECTED while tourism office/campaign is ACCEPTED.
  const genericHit = verifyResultAgainstEvidence({ title: 'Arizona', description: 'state in the United States' }, graph);
  const campaignHit = verifyResultAgainstEvidence({
    title: 'Arizona Office of Tourism',
    description: 'Official tourism promotion agency for Arizona and Grand Canyon travel.',
    website: 'https://www.visitarizona.com/',
  }, graph);
  assert.equal(genericHit.accepted, false);
  assert.equal(campaignHit.accepted, true);

  // High OCR confidence (97%) must NOT inflate weak entity identification certainty!
  const conf = computeSeparatedConfidence({
    ocrConfidence: 97,
    ocrReadable: true,
    detectionMatch: true,
    relationshipScore: graph.relationshipScore,
    hasRelatedElements: true,
    entityMatchScore: 0.48,
    hasVerifiedEntity: false,
    sourceClass: 'unverified',
  });
  assert.equal(conf.ocr.score, 97);
  assert.equal(conf.ocr.basis, 'model');
  assert.ok(conf.entityIdentification.score < 50);
  assert.equal(conf.entityIdentification.basis, 'heuristic');
  assert.notEqual(conf.overallStatus, 'confirmed');
});

test('ACCEPTANCE 2: Incomplete selection recovers truncated word while preserving original text', () => {
  const res = detectIncompleteSelection({
    coreText: 'ARIZON',
    expandedText: 'ARIZONA\nTHE GRAND CANYON STATE',
  });
  assert.equal(res.isIncomplete, true);
  assert.equal(res.truncationDetected, true);
  assert.equal(res.suggestedText, 'ARIZONA');
  assert.ok(res.missingLines.includes('THE GRAND CANYON STATE'));
});

test('ACCEPTANCE 3: Multi-scale OCR reconciliation & image enhancement handle difficult text honestly', () => {
  const lowQuality = assessCropQuality({ width: 48, height: 18, data: solidRgba(120, 120, 120, 48 * 18) });
  assert.equal(lowQuality.readable, false);
  assert.ok(lowQuality.warning);

  // Ensure unsharp mask and adaptive threshold mutate image buffer safely without NaN.
  const buf = new Uint8ClampedArray(12 * 12 * 4);
  for (let i = 0; i < buf.length; i += 4) {
    const v = ((i / 4) % 12 < 6) ? 60 : 210;
    buf[i] = v; buf[i + 1] = v; buf[i + 2] = v; buf[i + 3] = 255;
  }
  const img = { width: 12, height: 12, data: buf };
  applyUnsharpMask(img, 0.7);
  applyAdaptiveThreshold(img, 3, 5);
  assert.ok(img.data[0] === 0 || img.data[0] === 255);

  const reconciled = reconcileOcrPasses([
    { passName: 'contrast-1x', rawText: 'ARIZ0NA', confidence: 52, words: [] },
    { passName: 'sharpen-1.75x', rawText: 'ARIZONA\nRediscoverAZ.com', confidence: 84, words: [] },
    { passName: 'adaptive-threshold', rawText: 'ARIZONA\nGRAND CANYON', confidence: 76, words: [] },
  ]);
  assert.equal(reconciled.bestPass, 'sharpen-1.75x');
  assert.ok(reconciled.entities.urls.some((u) => u.domain === 'rediscoveraz.com'));
  assert.ok(reconciled.passSummaries.length === 3);
});

test('ACCEPTANCE 4: Serena Hotel best-viewpoint scoring prefers clear facing view over wall-hugging rear shot', () => {
  const hotel = { lat: 0.3192287, lng: 32.586366 };
  const wallHugging = {
    id: 'wall-shot',
    is_pano: false,
    compass_angle: 180, // facing south (away from hotel to north!)
    computed_geometry: { coordinates: [hotel.lng, hotel.lat - 0.00003] }, // ~3 m away
    width: 1280,
    height: 720,
    quality_score: 0.3,
  };
  const clearFacing = {
    id: 'clear-facade',
    is_pano: true,
    compass_angle: 0, // facing north straight toward hotel
    computed_geometry: { coordinates: [hotel.lng, hotel.lat - 0.00032] }, // ~35 m across street
    width: 4096,
    height: 2048,
    quality_score: 0.85,
  };
  const ranked = rankViewpointsForTarget([wallHugging, clearFacing], hotel);
  assert.equal(ranked[0].img.id, 'clear-facade');
  assert.equal(ranked[0].eval.isGoodView, true);
  assert.ok(ranked[0].eval.distanceMetres >= 25 && ranked[0].eval.distanceMetres <= 45);
});

test('ACCEPTANCE 5 & 6: Photon query parser honours country qualifiers, famous landmarks, and honest brand mismatches', async () => {
  const ug = parseLocationQuery('Uganda Stadium');
  assert.equal(ug.country, 'uganda');
  assert.equal(ug.categoryHint, 'stadium');
  assert.equal(ug.shouldUseCameraBias, false);

  const gw = parseLocationQuery('Great Wall of China');
  assert.equal(gw.isGlobalLandmark, true);
  assert.equal(gw.shouldUseCameraBias, false);

  let capturedUrl = '';
  const gwRes = await autocompleteDestinations('Great Wall of China', {
    biasCoords: { lat: 0.3192, lng: 32.5864 }, // Kampala — must NOT bias global landmark!
    fetchFn: async (url) => {
      capturedUrl = String(url);
      return {
        ok: true,
        json: async () => ({
          features: [{
            geometry: { coordinates: [116.5704, 40.4319] },
            properties: { name: 'Great Wall of China', country: 'China', osm_key: 'historic', osm_value: 'monument', osm_type: 'way', osm_id: 1 },
          }],
        }),
      };
    },
  });
  assert.equal(capturedUrl.includes('lat='), false);
  assert.equal(gwRes.results[0].country, 'China');

  const marriottRes = await autocompleteDestinations('Marriott Hotel Uganda', {
    fetchFn: async () => ({
      ok: true,
      json: async () => ({
        features: [{
          geometry: { coordinates: [114.16, 22.27] },
          properties: { name: 'JW Marriott Hotel Hong Kong', country: 'China', osm_key: 'tourism', osm_value: 'hotel', osm_type: 'node', osm_id: 2 },
        }],
      }),
    }),
  });
  assert.ok(marriottRes.notice?.includes('No verified Marriott match found in Uganda'));
});

test('ACCEPTANCE 7 & 8: Bank of Uganda is red institution, relations parse cleanly, minimap toggles filter tiers, and Nearby Places covers full zone', () => {
  assert.equal(classifyPlaceTier({ name: 'Bank of Uganda Kampala', amenity: 'bank', building: 'yes' }), 'institution');
  assert.equal(classifyPlaceTier({ name: 'Mandela National Stadium', leisure: 'stadium' }), 'landmark');
  assert.equal(classifyPlaceTier({ name: 'Corner Espresso', amenity: 'cafe' }), 'commercial');

  const origin = { name: 'Kampala Center', lat: 0.31376, lng: 32.58094 };
  const zone = new ExplorationZone(origin, 500);
  const farLandmark = ahead(origin, 45, 340); // outside 75 m discovery radius & 200 m tile preload!

  const parsed = parseAndAssociatePlaces({
    elements: [
      { type: 'relation', id: 77, tags: { name: 'Parliament of Uganda', amenity: 'parliament' }, center: { lat: farLandmark.lat, lon: farLandmark.lng } },
      { type: 'way', id: 88, tags: { name: 'Bank of Uganda', amenity: 'bank', building: 'yes' }, center: { lat: origin.lat, lon: origin.lng } },
      { type: 'node', id: 99, lat: origin.lat + 0.0004, lon: origin.lng, tags: { name: 'City Mall', shop: 'mall' } },
      { type: 'node', id: 100, lat: origin.lat + 0.0005, lon: origin.lng, tags: { name: 'Daily Café', amenity: 'cafe' } },
    ],
  });
  assert.ok(parsed.some((p) => p.name === 'Parliament of Uganda' && p.tier === 'institution'));
  assert.ok(parsed.some((p) => p.name === 'Bank of Uganda' && p.tier === 'institution'));
  assert.ok(parsed.some((p) => p.name === 'City Mall' && p.tier === 'landmark'));
  assert.ok(parsed.some((p) => p.name === 'Daily Café' && p.tier === 'commercial'));

  // Nearby Places includes Parliament even though it's 340 m away.
  const nearby = getSortedNearbyPlaces(parsed, origin, zone, 'all');
  assert.ok(nearby.some((p) => p.name === 'Parliament of Uganda' && p.distanceMetres > 300));

  // Minimap category filter toggle hides commercial while preserving red & gold.
  const onlyPublic = clusterMinimapPlaces(
    parsed.map((p, i) => ({ ...p, x: 20 + i * 25, y: 50 })),
    (p) => ({ x: p.x, y: p.y }),
    { enabledTiers: new Set(['institution']) },
  );
  assert.equal(onlyPublic.length, 2);
  assert.ok(onlyPublic.every((c) => c.tier === 'institution'));
});
