import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateDiscovery } from '../src/discovery.js';
import { ExplorationZone } from '../src/exploration-zone.js';
import { ahead } from '../src/geo.js';

const ORIGIN = { name: 'Serena Hotel, Kampala', lat: 0.3192287, lng: 32.586366 };

function makePlace(id, name, bearing, dist, extra = {}) {
  const pos = ahead(ORIGIN, bearing, dist);
  return {
    id,
    name,
    category: extra.category ?? 'Hotel',
    lat: pos.lat,
    lng: pos.lng,
    estHeightMetres: extra.height ?? 16,
    hasBuildingFootprint: extra.footprint ?? true,
    infoScore: extra.infoScore ?? 5,
    source: 'openstreetmap',
  };
}

test('progressive discovery filters out places outside zone and beyond discovery proximity', () => {
  const zone = new ExplorationZone(ORIGIN, 500);
  const places = [
    makePlace('near', 'Serena Hotel', 0, 35),
    makePlace('mid', 'Far Inside Zone', 0, 180), // inside 500 m zone, outside 75 m discovery radius
    makePlace('out', 'Outside City', 0, 800), // outside 500 m zone
  ];

  const res = evaluateDiscovery({
    cameraCoords: ORIGIN,
    cameraBearing: 0,
    zone,
    places,
    settings: { buildingDiscoveryRadius: 75, requireCameraVisibility: true },
  });

  assert.equal(res.counts.inZone, 2);
  assert.equal(res.counts.inRange, 1);
  assert.equal(res.visibleMarkers.length, 1);
  assert.equal(res.visibleMarkers[0].place.id, 'near');
  assert.equal(res.activeCandidate?.place.id, 'near');
});

test('camera visibility gate hides establishments behind the viewer when enabled', () => {
  const zone = new ExplorationZone(ORIGIN, 500);
  const behind = makePlace('b1', 'Behind Café', 180, 30);

  const strict = evaluateDiscovery({
    cameraCoords: ORIGIN,
    cameraBearing: 0,
    zone,
    places: [behind],
    settings: { buildingDiscoveryRadius: 75, requireCameraVisibility: true },
  });
  assert.equal(strict.visibleMarkers.length, 0);

  const loose = evaluateDiscovery({
    cameraCoords: ORIGIN,
    cameraBearing: 0,
    zone,
    places: [behind],
    settings: { buildingDiscoveryRadius: 75, requireCameraVisibility: false },
  });
  assert.equal(loose.visibleMarkers.length, 1);
});

test('prioritizes closer, better-supported footprint establishments and skips dismissed ones', () => {
  const zone = new ExplorationZone(ORIGIN, 500);
  const a = makePlace('a', 'Grand Hotel', 2, 28, { footprint: true, infoScore: 8 });
  const b = makePlace('b', 'Small Kiosk', 15, 68, { footprint: false, infoScore: 1 });

  const first = evaluateDiscovery({
    cameraCoords: ORIGIN,
    cameraBearing: 0,
    zone,
    places: [b, a],
    settings: { buildingDiscoveryRadius: 75, requireCameraVisibility: true },
  });
  assert.equal(first.activeCandidate?.place.id, 'a');

  zone.dismiss('a');
  const afterDismiss = evaluateDiscovery({
    cameraCoords: ORIGIN,
    cameraBearing: 0,
    zone,
    places: [b, a],
    settings: { buildingDiscoveryRadius: 75, requireCameraVisibility: true },
  });
  assert.equal(afterDismiss.visibleMarkers.some((m) => m.place.id === 'a'), false);
  assert.equal(afterDismiss.activeCandidate?.place.id, 'b');
});
