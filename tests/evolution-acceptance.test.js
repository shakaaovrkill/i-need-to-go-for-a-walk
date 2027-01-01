import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectHardwareProfile,
  fuseEngineOutputs,
  runMultiModelOrchestration,
} from '../src/ai-orchestrator.js';
import { evaluateDiscovery, isOccludedByForegroundObject } from '../src/discovery.js';
import { ExplorationZone } from '../src/exploration-zone.js';
import { ahead, validateCoordinateQuery } from '../src/geo.js';
import { evaluateViewpointArrival } from '../src/imagery.js';
import { LearningStore } from '../src/learning-store.js';
import { extractTextEntities } from '../src/ocr.js';
import {
  PlacesRepository,
  autocompleteDestinations,
  classifySearchIntent,
  groupSearchResults,
  parseAndAssociatePlaces,
} from '../src/places.js';
import { VehicleCategory, buildStructuredVehicleResearch } from '../src/vehicle-engine.js';

test('TEST A: Uber vehicle separates operator (Uber) from manufacturer (Toyota) and model (Prius)', () => {
  const res = buildStructuredVehicleResearch({
    detections: [{ group: 'vehicle', label: 'Car' }],
    ocrText: 'UBER\nTOYOTA PRIUS',
    ocrEntities: extractTextEntities('UBER\nTOYOTA PRIUS'),
  });
  assert.equal(res.category, VehicleCategory.RideHailing);
  assert.equal(res.operator?.name, 'Uber');
  assert.equal(res.manufacturer, 'Toyota');
  assert.equal(res.model, 'Prius');
  assert.notEqual(res.manufacturer, 'Uber');
  assert.ok(res.links.some((l) => l.type === 'Official manufacturer' && l.url.includes('toyota.com')));
  assert.ok(res.links.some((l) => l.type === 'Official operator' && l.url.includes('uber.com')));
  assert.ok(res.name.includes('Toyota Prius'));
});

test('TEST B: Ice cream truck recognises category from SHAKES / SUNDAES cues instead of Unidentified Car', () => {
  const text = 'EDNES\nSHAKES\nSUNDAES\nTENNEY';
  const res = buildStructuredVehicleResearch({
    detections: [{ group: 'vehicle', label: 'Truck' }],
    ocrText: text,
    ocrEntities: extractTextEntities(text),
  });
  assert.equal(res.category, VehicleCategory.IceCreamTruck);
  assert.equal(res.businessAd?.detected, true);
  assert.ok(res.businessAd.products.includes('shakes'));
  assert.ok(res.businessAd.products.includes('sundaes'));
  assert.ok(!/unidentified car/i.test(res.name));
  assert.ok(res.links.some((l) => decodeURIComponent(l.url).toLowerCase().includes('ice cream truck')));
});

test('TEST C: Building discovery tags depend on horizontal + vertical FOV and hide when occluded by foreground object', () => {
  const origin = { name: 'Bank of Uganda', lat: 0.31376, lng: 32.58094 };
  const zone = new ExplorationZone(origin, 500);
  const bankAhead = ahead(origin, 90, 45);
  const place = { id: 'bou', name: 'Bank of Uganda', category: 'Bank', tier: 'institution', ...bankAhead, estHeightMetres: 24 };

  // Facing directly toward the building -> tag appears.
  const visible = evaluateDiscovery({ cameraCoords: origin, cameraBearing: 90, cameraPitch: 0, zone, places: [place] });
  assert.equal(visible.visibleMarkers.length, 1);

  // Looking away (west) -> tag disappears.
  const turnedAway = evaluateDiscovery({ cameraCoords: origin, cameraBearing: 270, cameraPitch: 0, zone, places: [place] });
  assert.equal(turnedAway.visibleMarkers.length, 0);

  // Looking straight up/down far outside vertical FOV -> tag disappears.
  const pitchedAway = evaluateDiscovery({ cameraCoords: origin, cameraBearing: 90, cameraPitch: 65, zone, places: [place] });
  assert.equal(pitchedAway.visibleMarkers.length, 0);

  // Foreground bus blocking the ray at image centre -> tag suppressed by conservative occlusion check.
  const foregroundBus = [{ group: 'vehicle', label: 'Bus', basicBbox: { x1: 0.42, x2: 0.58, y1: 0.25, y2: 0.72 } }];
  assert.equal(isOccludedByForegroundObject(90, 90, 45, foregroundBus), true);
  const occluded = evaluateDiscovery({
    cameraCoords: origin,
    cameraBearing: 90,
    cameraPitch: 0,
    imageCompass: 90,
    detections: foregroundBus,
    zone,
    places: [place],
  });
  assert.equal(occluded.visibleMarkers.length, 0);
  assert.equal(occluded.counts.occluded, 1);
});

test('TEST D: Minimap View This Location detects at-view, rotate-only, and navigate states accurately', () => {
  const hotel = { lat: 0.3192287, lng: 32.586366 };
  const closeFacing = ahead(hotel, 180, 40); // south of hotel, looking north (0°)
  assert.equal(evaluateViewpointArrival(closeFacing, 0, hotel, { isPano: true }).state, 'at-view');

  // Same close spot but facing south (180°, away!) -> MUST NOT count as already viewing!
  assert.equal(evaluateViewpointArrival(closeFacing, 180, hotel, { isPano: true }).state, 'rotate-only');

  // Far away -> must offer "View this location" navigation.
  const far = ahead(hotel, 180, 260);
  assert.equal(evaluateViewpointArrival(far, 0, hotel, { isPano: true }).state, 'navigate');
});

test('TEST E: Multi-occupant building preserves separate clickable business occupant records', () => {
  const parsed = parseAndAssociatePlaces({
    elements: [
      {
        type: 'way',
        id: 500,
        tags: { name: 'Unity Plaza', building: 'retail', shop: 'mall' },
        geometry: [
          { lat: 0.310, lon: 32.580 },
          { lat: 0.310, lon: 32.582 },
          { lat: 0.312, lon: 32.582 },
          { lat: 0.312, lon: 32.580 },
          { lat: 0.310, lon: 32.580 },
        ],
      },
      { type: 'node', id: 501, lat: 0.311, lon: 32.581, tags: { name: 'Corner Bank', amenity: 'bank' } },
      { type: 'node', id: 502, lat: 0.3112, lon: 32.5812, tags: { name: 'Bistro Nine', amenity: 'restaurant' } },
    ],
  });
  const plaza = parsed.find((p) => p.name === 'Unity Plaza');
  assert.ok(plaza);
  assert.equal(plaza.businesses.length, 2);
  assert.ok(parsed.some((p) => p.name === 'Corner Bank' && p.buildingName === 'Unity Plaza'));
  assert.ok(parsed.some((p) => p.name === 'Bistro Nine' && p.buildingName === 'Unity Plaza'));
});

test('TEST F: Ambiguous "Google" search classifies intent as company and groups company vs places cleanly', () => {
  assert.equal(classifySearchIntent('Google'), 'company');
  const groups = groupSearchResults([
    { shortName: 'Googleplex', subtitle: 'Headquarters, Mountain View, USA', osmValue: 'office' },
    { shortName: 'Google Store Chelsea', subtitle: 'New York, USA', osmValue: 'electronics' },
    { shortName: 'Google Campus London', subtitle: 'London, UK', osmValue: 'office' },
  ], 'Google');
  assert.ok(groups.some((g) => g.label === 'Companies & organisations' && g.items.length >= 2));
  assert.ok(groups.some((g) => g.label === 'Places & facilities' && g.items.some((i) => i.shortName.includes('Store'))));
});

test('TEST G: Direct coordinate search validates lat/lng ranges and returns helpful errors', async () => {
  assert.equal(validateCoordinateQuery('40.7484, -73.9857').valid, true);
  const badLat = validateCoordinateQuery('95.5, -73.9857');
  assert.equal(badLat.valid, false);
  assert.match(badLat.error, /Latitude/);
  const badLng = validateCoordinateQuery('0.3476, 210.0');
  assert.equal(badLng.valid, false);
  assert.match(badLng.error, /Longitude/);

  const res = await autocompleteDestinations('95.5, -73.9857');
  assert.equal(res.results.length, 0);
  assert.match(res.notice, /Latitude/);
});

test('TEST H: PlacesRepository stale-while-revalidate picks up new buildings without duplicates', async () => {
  let clock = 1000;
  let call = 0;
  const origin = { name: 'Test Area', lat: 0.31376, lng: 32.58094 };
  const zone = new ExplorationZone(origin, 500);
  const repo = new PlacesRepository({
    cacheTtlMs: 10000,
    nowFn: () => clock,
    fetchFn: async () => {
      call += 1;
      const elements = [{ type: 'node', id: 1, lat: origin.lat, lon: origin.lng, tags: { name: 'Bank of Uganda', amenity: 'bank' } }];
      if (call >= 2) {
        elements.push({ type: 'node', id: 2, lat: origin.lat + 0.0005, lon: origin.lng, tags: { name: 'New Tower Café', amenity: 'cafe' } });
      }
      return { ok: true, status: 200, json: async () => ({ elements }) };
    },
  });
  repo.staleAfterMs = 2000;

  const first = await repo.loadZoneOverview(zone);
  assert.equal(first.length, 1);

  // Advance beyond staleAfterMs (still inside TTL!) -> background refresh adds new place cleanly.
  clock += 3000;
  let updatedList = [];
  await new Promise((resolve) => {
    repo.revalidateIfStale(zone, origin, 200, { onUpdate: (list) => { updatedList = list; resolve(); } });
    setTimeout(resolve, 60);
  });
  assert.equal(updatedList.length, 2);
  assert.ok(updatedList.some((p) => p.name === 'New Tower Café'));
  assert.equal(repo.getDiagnostics(zone).cachedInZone, 2);
});

test('TEST I: Multi-model orchestrator isolates failing engine while others complete and keeps hardware limits', async () => {
  const hwLow = detectHardwareProfile({ hardwareConcurrency: 2, deviceMemory: 2 });
  assert.equal(hwLow.tier, 'low');
  assert.equal(hwLow.maxParallelEngines, 1);

  const orch = await runMultiModelOrchestration({
    hardware: detectHardwareProfile({ hardwareConcurrency: 8, deviceMemory: 8, gpu: {} }),
    engines: [
      { id: 'ocr', label: 'OCR', run: async () => ({ rawText: 'SHAKES SUNDAES', confidence: 78 }) },
      { id: 'qr', label: 'QR', run: async () => { throw new Error('Simulated QR engine failure'); } },
      { id: 'detections', label: 'Detections', run: async () => [{ group: 'vehicle', label: 'Truck' }] },
    ],
  });
  assert.equal(orch.partialFailure, true);
  assert.equal(orch.failed.length, 1);
  assert.equal(orch.failed[0].id, 'qr');

  const fused = fuseEngineOutputs(orch);
  assert.equal(fused.ocr.rawText, 'SHAKES SUNDAES');
  assert.equal(fused.detections.length, 1);
  assert.deepEqual(fused.qrCodes, []);
});

test('LEARNING STORE: Separates candidate corrections from trusted rules and supports clearing', () => {
  const store = new LearningStore({ confirmationThreshold: 2, persist: false });
  const first = store.recordCorrection({ signature: 'EDNES SHAKES', correctedCategory: 'Ice cream truck', ocrKeywords: ['shakes'], kind: 'vehicle' });
  assert.equal(first.status, 'candidate'); // Single edit does NOT permanently corrupt!

  const second = store.recordCorrection({ signature: 'EDNES SHAKES', correctedCategory: 'Ice cream truck', ocrKeywords: ['sundaes'], kind: 'vehicle' });
  assert.equal(second.status, 'trusted'); // Promoted after second confirmation!

  const hint = store.findMatchingHint({ text: 'EDNES SHAKES & SUNDAES', kind: 'vehicle' });
  assert.equal(hint?.correctedCategory, 'Ice cream truck');
  assert.equal(hint?.isTrusted, true);

  store.recordOcrPassWin('sharpen-1.75x');
  store.recordOcrPassWin('sharpen-1.75x');
  assert.equal(store.getPreferredOcrPass(), 'sharpen-1.75x');

  store.clearAll();
  assert.equal(store.getSummary().totalCorrections, 0);
});
