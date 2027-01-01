import test from 'node:test';
import assert from 'node:assert/strict';
import { ExplorationZone } from '../src/exploration-zone.js';
import { ahead } from '../src/geo.js';
import {
  PlacesRepository,
  classifyOsmCategory,
  classifyPlaceTier,
  deduplicatePlaces,
  parseAndAssociatePlaces,
  sanitizePublicUrl,
  searchDestination,
} from '../src/places.js';

test('sanitizePublicUrl allows only http/https and rejects javascript: URLs', () => {
  assert.equal(sanitizePublicUrl('https://serenahotels.com'), 'https://serenahotels.com/');
  assert.equal(sanitizePublicUrl('example.com/menu'), 'https://example.com/menu');
  assert.equal(sanitizePublicUrl('javascript:alert(1)'), null);
  assert.equal(sanitizePublicUrl(''), null);
});

test('classifyOsmCategory maps OSM tags cleanly', () => {
  assert.equal(classifyOsmCategory({ tourism: 'hotel' }), 'Hotel');
  assert.equal(classifyOsmCategory({ amenity: 'cafe' }), 'Café');
  assert.equal(classifyOsmCategory({ shop: 'mall' }), 'Shopping Centre');
  assert.equal(classifyOsmCategory({ office: 'company' }), 'Office');
});

test('classifyPlaceTier assigns institution, landmark, and commercial tiers accurately', () => {
  assert.equal(classifyPlaceTier({ name: 'Bank of Uganda', amenity: 'bank' }), 'institution');
  assert.equal(classifyPlaceTier({ office: 'government', name: 'Ministry of Health' }), 'institution');
  assert.equal(classifyPlaceTier({ amenity: 'embassy', name: 'Example Embassy' }), 'institution');
  assert.equal(classifyPlaceTier({ landuse: 'military', name: 'Barracks' }), 'institution');
  assert.equal(classifyPlaceTier({ tourism: 'hotel', name: 'Kampala Serena Hotel' }), 'landmark');
  assert.equal(classifyPlaceTier({ shop: 'mall', name: 'Acacia Mall' }), 'landmark');
  assert.equal(classifyPlaceTier({ amenity: 'theatre', name: 'National Theatre' }), 'landmark');
  assert.equal(classifyPlaceTier({ amenity: 'restaurant', name: 'Corner Bistro' }), 'commercial');
  assert.equal(classifyPlaceTier({ amenity: 'bank', name: 'Local Retail Bank' }), 'commercial');
  assert.equal(classifyPlaceTier({ shop: 'books', name: 'Page Turner Books' }), 'commercial');
});

test('parseAndAssociatePlaces links interior POIs to their building footprint and ignores distant unrelated buildings', () => {
  const mock = {
    elements: [
      {
        type: 'way',
        id: 10,
        tags: { building: 'commercial', name: 'Acacia Arcade' },
        geometry: [
          { lat: 0.3190, lon: 32.5860 },
          { lat: 0.3190, lon: 32.5864 },
          { lat: 0.3194, lon: 32.5864 },
          { lat: 0.3194, lon: 32.5860 },
          { lat: 0.3190, lon: 32.5860 },
        ],
      },
      {
        type: 'node',
        id: 101,
        lat: 0.3192,
        lon: 32.5862,
        tags: { name: 'Roast House', amenity: 'cafe', opening_hours: '07:00-20:00' },
      },
      {
        type: 'node',
        id: 102,
        lat: 0.3208, // ~180 m away — must NOT attach to Acacia Arcade
        lon: 32.5875,
        tags: { name: 'Distant Bank', amenity: 'bank' },
      },
    ],
  };

  const places = parseAndAssociatePlaces(mock);
  const cafe = places.find((p) => p.name === 'Roast House');
  const bank = places.find((p) => p.name === 'Distant Bank');
  assert.ok(cafe && bank);
  assert.equal(cafe.association, 'building-interior');
  assert.equal(cafe.buildingId, 'way-10');
  assert.equal(cafe.buildingName, 'Acacia Arcade');
  assert.equal(bank.association, 'standalone-poi');
  assert.equal(bank.buildingId, null);
});

test('deduplicatePlaces merges near-identical records keeping richer metadata', () => {
  const merged = deduplicatePlaces([
    { id: 'n1', name: 'Kampala Serena Hotel', lat: 0.3192, lng: 32.5864, infoScore: 2 },
    { id: 'w1', name: 'Kampala Serena Hotel', lat: 0.31922, lng: 32.58642, infoScore: 7, website: 'https://serenahotels.com' },
  ]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].id, 'w1');
});

test('PlacesRepository caches spatial tiles, deduplicates in-flight calls, and respects zone bounds', async () => {
  let fetches = 0;
  let now = 1000;
  const origin = { name: 'Center', lat: 0.3192, lng: 32.5864 };
  const zone = new ExplorationZone(origin, 500);
  const insidePoi = ahead(origin, 90, 40);
  const outsidePoi = ahead(origin, 90, 750);

  const repo = new PlacesRepository({
    minRequestIntervalMs: 0,
    cacheTtlMs: 5000,
    nowFn: () => now,
    fetchFn: async () => {
      fetches += 1;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          elements: [
            { type: 'node', id: 1, lat: insidePoi.lat, lon: insidePoi.lng, tags: { name: 'Inside Café', amenity: 'cafe' } },
            { type: 'node', id: 2, lat: outsidePoi.lat, lon: outsidePoi.lng, tags: { name: 'Outside Shop', shop: 'books' } },
          ],
        }),
      };
    },
  });

  // Concurrent calls reuse in-flight requests cleanly.
  const [a, b] = await Promise.all([
    repo.loadAround(origin, 120, zone),
    repo.loadAround(origin, 120, zone),
  ]);
  const callsAfterFirst = fetches;
  assert.ok(callsAfterFirst >= 1);
  assert.ok(a.some((p) => p.name === 'Inside Café'));
  assert.equal(a.some((p) => p.name === 'Outside Shop'), false);
  assert.equal(b.length, a.length);

  // Repeat call before TTL expiry hits cache with zero extra requests.
  await repo.loadAround(origin, 120, zone);
  assert.equal(fetches, callsAfterFirst);

  // Expanding zone after keeping cache reveals newly eligible outside POI without duplicates.
  zone.setRadius(1000);
  const expanded = repo.getCachedInZone(zone);
  assert.ok(expanded.some((p) => p.name === 'Outside Shop'));

  // TTL expiry triggers fresh load.
  now += 6000;
  await repo.loadAround(origin, 120, zone);
  assert.ok(fetches > callsAfterFirst);
});

test('searchDestination supports direct coordinates and Nominatim results', async () => {
  const direct = await searchDestination('0.3192, 32.5864');
  assert.equal(direct.length, 1);
  assert.equal(direct[0].lat, 0.3192);

  const mockRes = await searchDestination('Serena Hotel, Kampala', {
    fetchFn: async () => ({
      ok: true,
      json: async () => [{
        place_id: 99,
        name: 'Kampala Serena Hotel',
        display_name: 'Kampala Serena Hotel, Kintu Road, Kampala, Uganda',
        lat: '0.3192287',
        lon: '32.5863660',
      }],
    }),
  });
  assert.equal(mockRes[0].shortName, 'Kampala Serena Hotel');
  assert.ok(Math.abs(mockRes[0].lat - 0.3192287) < 1e-6);
});
