import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildOrderingAndServiceLinks,
  detectBrandName,
  fetchRichCompanyProfile,
  findInZoneBranches,
  resolveVerifiedBrandAccent,
  runDeepDig,
} from '../src/business-intel.js';
import {
  formatCleanOcrLines,
  reconcileOcrPasses,
  resolveCleanTokenFromPasses,
  trimEdgeBorderRegion,
} from '../src/ocr.js';
import { autocompleteDestinations } from '../src/places.js';
import { buildSubjectHierarchy, previewSelectionSubject, SubjectCategory } from '../src/research-engine.js';
import { SavedDiscoveriesStore, buildSavedDiscoveryRecord } from '../src/saved-discoveries.js';
import {
  computeInitialism,
  fetchWithTimeout,
  fuzzySimilarity,
  groupSmartSearchResults,
  interpretSmartQuery,
} from '../src/search-intel.js';

// Helper mock localStorage for Node tests.
function createMockStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    clear: () => { map.clear(); },
  };
}

// Test A: Selection mode subject hierarchy never substitutes a nearby unrelated shop for a sign.
test('Test A: buildSubjectHierarchy separates primary sign subject from nearby business', () => {
  const nearbyShop = {
    id: 'shop-1',
    name: 'Corner Bakery',
    category: 'Bakery',
    website: 'https://cornerbakery.example',
  };
  const hierarchy = buildSubjectHierarchy({
    primaryTitle: 'CLUBHOUSE',
    classification: { category: SubjectCategory.Signboard },
    coreOcr: { cleanLines: ['CLUBHOUSE'] },
    matchedPlace: { place: nearbyShop, distance: 12 },
    contextGraph: { combinedText: 'CLUBHOUSE', relatedElements: [] },
  });
  assert.equal(hierarchy.primarySubject, 'CLUBHOUSE');
  assert.equal(hierarchy.associatedBusiness, null);
  assert.ok(hierarchy.nearbyBusiness);
  assert.equal(hierarchy.nearbyBusiness.name, 'Corner Bakery');

  // Matching brand word promotes place to associatedBusiness.
  const kfcPlace = { id: 'kfc-1', name: 'KFC Kampala', category: 'Restaurant' };
  const linked = buildSubjectHierarchy({
    primaryTitle: 'KFC Drive Thru',
    classification: { category: SubjectCategory.Signboard },
    coreOcr: { cleanLines: ['KFC Drive Thru'] },
    matchedPlace: { place: kfcPlace, distance: 8 },
    contextGraph: { combinedText: 'KFC Drive Thru', relatedElements: [] },
  });
  assert.ok(linked.associatedBusiness);
  assert.equal(linked.associatedBusiness.name, 'KFC Kampala');
  assert.equal(linked.nearbyBusiness, null);

  // Preview label warns when unsegmented sign region is drawn.
  const preview = previewSelectionSubject(
    { screenBbox: { minX: 10, minY: 10, maxX: 250, maxY: 90, width: 240, height: 80, cx: 130, cy: 50 } },
    { detections: [], places: [nearbyShop] },
  );
  assert.match(preview.label, /Sign/i);
  assert.equal(preview.isSegmented, false);
});

// Test B: CLUBHOUSE vs RECLUBHOUSE / SEVEN OCR border-artifact recovery.
test('Test B: OCR edge trim and reconciliation recover CLUBHOUSE cleanly over RECLUBHOUSE', () => {
  const trimmed = trimEdgeBorderRegion({ minX: 100, minY: 50, maxX: 300, maxY: 130, width: 200, height: 80 });
  assert.ok(trimmed.minX > 100 && trimmed.maxX < 300);

  const cleaned = resolveCleanTokenFromPasses('RECLUBHOUSE', [new Set(['CLUBHOUSE'])]);
  assert.equal(cleaned, 'CLUBHOUSE');

  const result = reconcileOcrPasses([
    { passName: 'raw-contrast', rawText: 'RECLUBHOUSE\nSEVEN', confidence: 58 },
    { passName: 'inner-trim', rawText: 'CLUBHOUSE', confidence: 51 },
    { passName: 'adaptive-threshold', rawText: 'CLUBHOUSE', confidence: 49 },
  ]);
  assert.ok(result.cleanLines.some((l) => l.toUpperCase().includes('CLUBHOUSE')));
  assert.ok(!result.cleanLines.some((l) => l.toUpperCase() === 'RECLUBHOUSE'));
  assert.ok(result.diagnostics);

  const formatted = formatCleanOcrLines('CLUBHOUSE\nRECLUBHOUSE', {
    confidence: 52,
    agreementScore: 0.35,
    uncertainTokens: ['RECLUBHOUSE'],
    passTokenSets: [new Set(['CLUBHOUSE']), new Set(['RECLUBHOUSE'])],
  });
  assert.ok(formatted.cleanLines.includes('CLUBHOUSE'));
});

// Test C: KFC brand vs local branch + Wikidata current vs former CEO (P582 check).
test('Test C: fetchRichCompanyProfile separates current vs former CEO via P582 qualifier', async () => {
  const mockFetch = async (url) => {
    const s = String(url);
    if (s.includes('wbsearchentities')) {
      return { ok: true, json: async () => ({ search: [{ id: 'Q524757' }] }) };
    }
    if (s.includes('ids=Q524757')) {
      return {
        ok: true,
        json: async () => ({
          entities: {
            Q524757: {
              labels: { en: { value: 'KFC' } },
              descriptions: { en: { value: 'American fast food restaurant chain' } },
              sitelinks: { enwiki: { title: 'KFC' } },
              claims: {
                P112: [{ mainsnak: { datavalue: { value: { id: 'Q210772' } } } }],
                P169: [
                  { mainsnak: { datavalue: { value: { id: 'Q1001' } } } }, // Current CEO (no P582)
                  { mainsnak: { datavalue: { value: { id: 'Q1002' } } }, qualifiers: { P582: [{ datavalue: { value: { time: '+2020-01-01T00:00:00Z' } } }] } }, // Former CEO
                ],
                P749: [{ mainsnak: { datavalue: { value: { id: 'Q209564' } } } }],
                P154: [{ mainsnak: { datavalue: { value: 'KFC_logo.svg' } } }],
                P571: [{ mainsnak: { datavalue: { value: { time: '+1952-09-24T00:00:00Z' } } } }],
              },
            },
          },
        }),
      };
    }
    if (s.includes('wbgetentities')) {
      return {
        ok: true,
        json: async () => ({
          entities: {
            Q210772: { labels: { en: { value: 'Harland Sanders' } } },
            Q1001: { labels: { en: { value: 'Current Leader' } } },
            Q1002: { labels: { en: { value: 'Former Leader' } } },
            Q209564: { labels: { en: { value: 'Yum! Brands' } } },
          },
        }),
      };
    }
    if (s.includes('wikipedia.org/api/rest_v1/page/summary')) {
      return { ok: true, json: async () => ({ extract: 'KFC is an American fast food restaurant chain founded in 1952.' }) };
    }
    return { ok: false };
  };

  assert.equal(detectBrandName('KFC - Acacia Mall'), 'KFC');
  const profile = await fetchRichCompanyProfile('KFC Test Brand', { fetchFn: mockFetch });
  assert.ok(profile);
  assert.equal(profile.parentCompany, 'Yum! Brands');
  assert.equal(profile.inception, '1952');
  assert.equal(profile.founders[0].name, 'Harland Sanders');
  assert.equal(profile.currentLeadership.length, 1);
  assert.equal(profile.currentLeadership[0].name, 'Current Leader');
  assert.equal(profile.formerLeadership.length, 1);
  assert.equal(profile.formerLeadership[0].name, 'Former Leader');
  assert.ok(profile.logoUrl.includes('KFC_logo.svg'));
});

// Test D: Deep Dig in-zone/regional branches, ordering links, and honest progress steps.
test('Test D: runDeepDig reports real steps, in-zone branches, and ordering links', async () => {
  const allPlaces = [
    { id: 'kfc-a', name: 'KFC Times Square', category: 'Restaurant', lat: 40.7574, lng: -73.9856, source: 'osm' },
    { id: 'kfc-b', name: 'KFC Midtown', category: 'Restaurant', lat: 40.7580, lng: -73.9840, source: 'osm' },
    { id: 'hotel-1', name: 'Plaza Hotel', category: 'Hotel', lat: 40.7578, lng: -73.9850, source: 'osm' },
  ];
  const inZone = findInZoneBranches('KFC', allPlaces, 'kfc-a', { lat: 40.7574, lng: -73.9856 });
  assert.equal(inZone.length, 1);
  assert.equal(inZone[0].id, 'kfc-b');

  const ordering = buildOrderingAndServiceLinks({
    name: 'KFC Times Square',
    brand: 'KFC',
    city: 'New York',
    category: 'Restaurant',
    website: 'https://www.kfc.com',
  });
  assert.ok(ordering.some((l) => l.url === 'https://www.kfc.com'));
  assert.ok(ordering.some((l) => /delivery/i.test(l.label)));
  assert.ok(ordering.some((l) => /careers/i.test(l.label)));

  const progressEvents = [];
  const res = await runDeepDig(
    {
      title: 'KFC Times Square',
      category: 'Restaurant',
      place: { ...allPlaces[0], address: 'Broadway, New York' },
      companyProfile: { qid: 'Q524757', founders: [{ name: 'Harland Sanders' }], website: 'https://www.kfc.com' },
    },
    {
      allPlaces,
      zone: { contains: () => true, origin: { name: 'Times Square, New York' } },
      fetchFn: async (u) => {
        const s = String(u);
        if (s.includes('photon')) {
          return {
            ok: true,
            json: async () => ({
              features: [
                { geometry: { coordinates: [-73.990, 40.761] }, properties: { osm_id: 99, name: 'KFC Uptown', city: 'New York' } },
              ],
            }),
          };
        }
        return { ok: true, json: async () => ({ query: { pages: {} } }) };
      },
      onProgress: (steps) => progressEvents.push(steps),
    },
  );
  assert.ok(progressEvents.length >= 2);
  assert.equal(res.inZoneBranches.length, 1);
  assert.equal(res.otherBranches.length, 1);
  assert.ok(res.steps.some((s) => s.id === 'photos' && s.status === 'unavailable'));
});

// Test E: Save Discovery stores complete snapshot and migrates legacy localStorage entries.
test('Test E: SavedDiscoveriesStore saves full snapshot and migrates legacy entries', () => {
  const prev = globalThis.localStorage;
  globalThis.localStorage = createMockStorage();
  try {
    globalThis.localStorage.setItem('savedVisualDiscoveries', JSON.stringify([
      { id: 'legacy-1', title: 'Old Place', category: 'Landmark', summary: 'Saved earlier', retrievedAt: '2026-01-01T00:00:00Z' },
    ]));
    const store = new SavedDiscoveriesStore({ persist: true });
    assert.equal(store.list().length, 1);
    assert.equal(store.list()[0].title, 'Old Place');

    const record = buildSavedDiscoveryRecord({
      dossier: { id: 'dos-1', title: 'Serena Hotel Kampala', category: 'Hotel', overview: 'Luxury hotel.', status: 'confirmed' },
      explorerState: { imageId: 'img-123', coords: { lat: 0.317, lng: 32.576 }, bearing: 120.4, pitch: -4.2, zoom: 1, isPano: true, radiusMetres: 500, nearbyPlaces: [{ id: 'n1', name: 'Bank of Uganda' }] },
      now: '2026-12-30T10:00:00Z',
    });
    store.save(record);
    assert.equal(store.list().length, 2);
    const saved = store.get('dos-1');
    assert.equal(saved.camera.imageId, 'img-123');
    assert.equal(saved.camera.bearing, 120.4);
    assert.equal(saved.exploration.radiusMetres, 500);
    assert.equal(saved.exploration.nearbySummary.length, 1);
  } finally {
    globalThis.localStorage = prev;
  }
});

// Test F: Rename, delete, and append-only enrichment preserve historical research.
test('Test F: SavedDiscoveriesStore supports rename, delete, and append-only enrichment', () => {
  const store = new SavedDiscoveriesStore({ persist: false });
  const rec = buildSavedDiscoveryRecord({
    dossier: { id: 'dos-2', title: 'Bank of Uganda', category: 'Bank', overview: 'Central bank.' },
    explorerState: { coords: { lat: 0.313, lng: 32.581 }, radiusMetres: 500 },
    now: '2026-12-30T10:00:00Z',
  });
  store.save(rec);
  store.rename(rec.id, 'BoU HQ');
  assert.equal(store.get(rec.id).title, 'BoU HQ');

  store.recordEnrichment(rec.id, {
    newFindings: ['Added founder record'],
    updatedNearby: [{ id: 'new-1', name: 'City Square' }],
    now: '2026-12-30T12:00:00Z',
  });
  const after = store.get(rec.id);
  assert.equal(after.enrichmentHistory.length, 1);
  assert.equal(after.lastEnrichedAt, '2026-12-30T12:00:00Z');
  assert.equal(after.research.summary, 'Central bank.'); // Original summary NOT overwritten!
  assert.ok(after.exploration.nearbySummary.some((p) => p.id === 'new-1'));

  assert.equal(store.remove(rec.id), true);
  assert.equal(store.has(rec.id), false);
});

// Test G: Product -> company mapping (ChatGPT -> OpenAI, never invents fake retail branch).
test('Test G: interpretSmartQuery maps ChatGPT to OpenAI product and organisation', () => {
  const smart = interpretSmartQuery('ChatGPT');
  assert.equal(smart.intent, 'product-company');
  assert.ok(smart.virtualResults.some((r) => r.resultType === 'product' && r.shortName === 'ChatGPT' && r.isVirtual));
  assert.ok(smart.virtualResults.some((r) => r.resultType === 'company' && r.shortName === 'OpenAI' && r.isVirtual));

  const groups = groupSmartSearchResults(smart.virtualResults, 'ChatGPT');
  assert.ok(groups.some((g) => g.label === 'Products'));
  assert.ok(groups.some((g) => g.label === 'Organisations'));
});

// Test H: Abbreviation & fuzzy search (SPENA -> St. Peter's Secondary School Naalya).
test('Test H: interpretSmartQuery expands SPENA without fabricating fake coordinates', () => {
  const smart = interpretSmartQuery('SPENA');
  assert.ok(smart.abbreviationMatches.length >= 1);
  assert.match(smart.abbreviationMatches[0].fullName, /St\.? Peter/i);
  assert.equal(smart.abbreviationMatches[0].lat, undefined);
  assert.equal(computeInitialism("St Peter's Naalya"), 'spn');
  assert.ok(fuzzySimilarity('Serena Htel', 'Serena Hotel') > 0.7);
});

// Test I: Search timeout & failure recovery never hang indefinitely.
test('Test I: fetchWithTimeout aborts slow providers and autocompleteDestinations degrades cleanly', async () => {
  await assert.rejects(
    () => fetchWithTimeout(
      (_url, { signal }) => new Promise((_, reject) => {
        signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      }),
      'https://example.com',
      { timeoutMs: 25 },
    ),
  );

  const res = await autocompleteDestinations('ChatGPT', {
    fetchFn: async () => { throw new Error('Network down'); },
  });
  assert.ok(res.results.length >= 1); // Virtual product/company results still surfaced!
  assert.ok(res.notice); // Clear user-facing notice instead of endless spinner!
});

// Test J: Verified brand accents return restrained dark-glass-safe accents only for known brands.
test('Test J: resolveVerifiedBrandAccent matches verified brands and returns null for unknown names', () => {
  const kfc = resolveVerifiedBrandAccent('KFC - Downtown');
  assert.ok(kfc);
  assert.equal(kfc.brand, 'KFC');
  assert.match(kfc.accent, /^#[0-9a-f]{6}$/i);

  const unknown = resolveVerifiedBrandAccent('Mystery Corner Shop');
  assert.equal(unknown, null);
});
