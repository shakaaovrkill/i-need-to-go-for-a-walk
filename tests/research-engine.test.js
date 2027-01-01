import test from 'node:test';
import assert from 'node:assert/strict';
import { ExplorationZone } from '../src/exploration-zone.js';
import { ahead } from '../src/geo.js';
import {
  ResearchEngine,
  SubjectCategory,
  buildVehicleResearch,
  classifySubject,
  fetchWikidataProfile,
  matchPlaceToSelection,
} from '../src/research-engine.js';

test('matchPlaceToSelection matches the establishment along the selected bearing inside the zone', () => {
  const origin = { name: 'Origin', lat: 0.3192, lng: 32.5864 };
  const zone = new ExplorationZone(origin, 500);
  const eastBuilding = ahead(origin, 90, 45);
  const westBuilding = ahead(origin, 270, 40);

  const places = [
    { id: 'east', name: 'Bank of Uganda', ...eastBuilding, hasBuildingFootprint: true, tier: 'institution' },
    { id: 'west', name: 'West Café', ...westBuilding, hasBuildingFootprint: false, tier: 'commercial' },
  ];
  const matched = matchPlaceToSelection({ imageCoords: origin, worldBearing: 92, angularWidthDeg: 20 }, places, zone);
  assert.equal(matched?.place.id, 'east');
});

test('classifySubject routes billboards, restaurant promos, vehicles, institutions, and unknowns properly', () => {
  assert.equal(
    classifySubject({ detections: [{ group: 'billboard', label: 'Billboard' }], ocrEntities: { rawText: 'Summer Sale', promoKeywords: ['sale'], lines: ['Summer Sale'] } }).category,
    SubjectCategory.Billboard,
  );
  const promo = classifySubject({
    detections: [{ group: 'sign', label: 'Shop Sign' }],
    ocrEntities: { rawText: 'Coffee Menu — 20% Off Happy Hour', promoKeywords: ['menu', 'happy hour'], lines: ['Coffee Menu'] },
  });
  assert.equal(promo.category, SubjectCategory.Advertisement);
  assert.equal(promo.subType, 'restaurant-promo');

  assert.equal(classifySubject({ detections: [{ group: 'vehicle', label: 'Car' }] }).category, SubjectCategory.Vehicle);

  assert.equal(
    classifySubject({ matchedPlace: { place: { name: 'Bank of Uganda', category: 'Bank', tier: 'institution' } } }).category,
    SubjectCategory.Bank,
  );
  assert.equal(
    classifySubject({ matchedPlace: { place: { name: 'Kampala Serena Hotel', category: 'Hotel', tier: 'landmark' } } }).category,
    SubjectCategory.Hotel,
  );
  assert.equal(
    classifySubject({ matchedPlace: { place: { name: 'Parliament of Uganda', category: 'Government', tier: 'institution' } } }).category,
    SubjectCategory.Government,
  );
  assert.equal(classifySubject({}).category, SubjectCategory.Unknown);
});

test('buildVehicleResearch avoids guessing specs/years/plates and provides safe search links', () => {
  const known = buildVehicleResearch([{ group: 'vehicle', label: 'Car' }], 'TOYOTA LAND CRUISER');
  assert.equal(known.manufacturer, 'Toyota');
  assert.equal(known.confidence, 'probable');
  assert.equal(known.productionPeriod, null);
  assert.ok(known.unconfirmed.some((t) => /licence plate/i.test(t)));
  assert.ok(known.links.some((l) => l.isSearch && l.url.includes('pinterest.com')));

  const unknown = buildVehicleResearch([{ group: 'vehicle', label: 'Truck' }], '');
  assert.equal(unknown.manufacturer, null);
  assert.equal(unknown.confidence, 'unverified');
});

test('fetchWikidataProfile resolves website, inception, socials, owner, and operator labels', async () => {
  const mockFetch = async (url) => {
    const s = String(url);
    if (s.includes('wbgetentities') && s.includes('Q487300')) {
      return {
        ok: true,
        json: async () => ({
          entities: {
            Q487300: {
              labels: { en: { value: 'Bank of Uganda' } },
              descriptions: { en: { value: 'central bank of Uganda' } },
              claims: {
                P856: [{ mainsnak: { datavalue: { value: 'https://www.bou.or.ug/' } } }],
                P571: [{ mainsnak: { datavalue: { value: { time: '+1966-01-01T00:00:00Z' } } } }],
                P2002: [{ mainsnak: { datavalue: { value: 'bou_official' } } }],
                P127: [{ mainsnak: { datavalue: { value: { id: 'Q1036' } } } }],
              },
            },
          },
        }),
      };
    }
    return {
      ok: true,
      json: async () => ({
        entities: {
          Q1036: { labels: { en: { value: 'Government of Uganda' } } },
        },
      }),
    };
  };

  const profile = await fetchWikidataProfile('Q487300', { fetchFn: mockFetch, nowFn: () => 1000 });
  assert.equal(profile.label, 'Bank of Uganda');
  assert.equal(profile.website, 'https://www.bou.or.ug/');
  assert.equal(profile.inception, '1966');
  assert.deepEqual(profile.owners, ['Government of Uganda']);
  assert.ok(profile.socials.some((x) => x.url === 'https://x.com/bou_official'));
});

test('ResearchEngine states unverified ownership honestly and maintains history & saved items', async () => {
  const engine = new ResearchEngine({
    fetchFn: async () => ({ ok: true, json: async () => ({ search: [] }) }),
  });

  const place1 = {
    id: 'way-1',
    name: 'Acacia Plaza',
    category: 'Shopping Centre',
    tier: 'landmark',
    osmType: 'way',
    osmId: 1,
    source: 'overpass',
    website: null,
  };
  const place2 = {
    id: 'node-2',
    name: 'Corner Café',
    category: 'Café',
    tier: 'commercial',
    osmType: 'node',
    osmId: 2,
    source: 'offline-demo',
  };

  const d1 = await engine.researchKnownPlace(place1, { enrichOnline: true });
  assert.equal(d1.ownership.owner, null);
  assert.equal(d1.ownership.summary, 'Property ownership could not be independently verified.');
  assert.ok(d1.sources.some((s) => s.label.includes('OpenStreetMap')));

  const d2 = await engine.researchKnownPlace(place2, { enrichOnline: false });
  assert.equal(engine.getPrevious(d2.id)?.id, d1.id);

  assert.equal(engine.toggleSaved(d1), true);
  assert.equal(engine.isSaved(d1.id), true);
  assert.equal(engine.toggleSaved(d1), false);
  assert.equal(engine.isSaved(d1.id), false);
});

test('ResearchEngine respects AbortSignal cancellation cleanly', async () => {
  const engine = new ResearchEngine();
  const ac = new AbortController();
  ac.abort();
  await assert.rejects(
    engine.researchSelection({ id: 's1', imageId: 'demo-1', basicBbox: { minX: 0, maxX: 1, minY: 0, maxY: 1 } }, { signal: ac.signal }),
    (err) => err?.name === 'AbortError',
  );
});
