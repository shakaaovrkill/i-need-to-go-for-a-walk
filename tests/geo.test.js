import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ahead,
  angleDiff,
  approxPolygonAreaM2,
  bboxAround,
  bearingBetween,
  bearingBetweenLngLat,
  cardinalLabel,
  damp,
  distanceMetres,
  formatDistance,
  fromMetres,
  haversineMetres,
  lerpAngle,
  parseLatLng,
  pickImage,
  pointInPolygon,
  polygonCentroid,
  rankImages,
  rotateToward,
  shortestAngleDelta,
  tilesIntersectingRadius,
  toMetres,
} from '../src/geo.js';

test('ahead, toMetres, fromMetres and haversineMetres agree accurately', () => {
  const origin = { lng: 32.586366, lat: 0.3192287 }; // Serena Hotel, Kampala
  const east500 = ahead(origin, 90, 500);
  const d = haversineMetres(origin, east500);
  assert.ok(Math.abs(d - 500) < 1.5);
  assert.ok(Math.abs(distanceMetres(origin, east500) - d) < 1e-6);

  const local = toMetres(origin, east500);
  assert.ok(Math.abs(local.x - 500) < 1.5 && Math.abs(local.y) < 1.0);
  const back = toMetres(origin, fromMetres(origin, { x: 40, y: -30 }));
  assert.ok(Math.abs(back.x - 40) < 0.05 && Math.abs(back.y + 30) < 0.05);
});

test('pointInPolygon, polygonCentroid and approxPolygonAreaM2 handle building footprints', () => {
  const square = [
    { lat: 0.3190, lon: 32.5860 },
    { lat: 0.3190, lon: 32.5864 },
    { lat: 0.3194, lon: 32.5864 },
    { lat: 0.3194, lon: 32.5860 },
    { lat: 0.3190, lon: 32.5860 },
  ];
  assert.equal(pointInPolygon({ lat: 0.3192, lng: 32.5862 }, square), true);
  assert.equal(pointInPolygon({ lat: 0.3198, lng: 32.5862 }, square), false);

  const c = polygonCentroid(square);
  assert.ok(Math.abs(c.lat - 0.3192) < 1e-5);
  assert.ok(Math.abs(c.lng - 32.5862) < 1e-5);
  assert.ok(approxPolygonAreaM2(square) > 1500);
});

test('tilesIntersectingRadius clamps tiles strictly inside the exploration zone', () => {
  const origin = { lat: 0.3192, lng: 32.5864 };
  const inside = tilesIntersectingRadius(origin, 200, {
    tileSizeDeg: 0.0015,
    zoneOrigin: origin,
    zoneRadiusMetres: 500,
  });
  assert.ok(inside.length >= 1 && inside.length <= 16);
  // Nearest tile is always ordered first.
  for (let i = 1; i < inside.length; i += 1) {
    assert.ok(inside[i].distFromCamera >= inside[i - 1].distFromCamera);
  }

  // Far outside the zone returns zero tiles (never queries outside the boundary).
  const outside = tilesIntersectingRadius(ahead(origin, 90, 2000), 200, {
    tileSizeDeg: 0.0015,
    zoneOrigin: origin,
    zoneRadiusMetres: 500,
  });
  assert.equal(outside.length, 0);
});

test('angles, bearings, formatDistance and cardinalLabel work across north wrap', () => {
  assert.equal(angleDiff(350, 10), 20);
  assert.equal(shortestAngleDelta(350, 10), 20);
  assert.equal(shortestAngleDelta(10, 350), -20);
  assert.equal(shortestAngleDelta(0, 180), 180);
  assert.equal(lerpAngle(350, 10, 0.5), 0);
  assert.equal(rotateToward(350, 20, 15), 5);
  assert.equal(Math.round(bearingBetween({ x: 0, y: 0 }, { x: 5, y: 0 })), 90);
  assert.ok(Math.abs(bearingBetweenLngLat({ lat: 0, lng: 0 }, ahead({ lat: 0, lng: 0 }, 225, 30)) - 225) < 0.2);
  assert.equal(cardinalLabel(90), 'E');
  assert.equal(formatDistance(42), '42 m');
  assert.equal(formatDistance(1000), '1 km');
  assert.equal(formatDistance(1250), '1.3 km');
});

test('parseLatLng, bboxAround, pickImage, rankImages, and damp behave cleanly', () => {
  assert.deepEqual(parseLatLng('0.3192, 32.5864'), { lat: 0.3192, lng: 32.5864 });
  assert.equal(parseLatLng('not coords'), null);
  const parts = bboxAround({ lat: 40.757417, lng: -73.985611 }, 100).split(',').map(Number);
  assert.equal(parts.length, 4);
  assert.ok(parts[0] < -73.985611 && parts[2] > -73.985611);

  const img = (id, lng, is_pano, sequence = 's') => ({
    id, is_pano, sequence, computed_geometry: { coordinates: [lng, 0] },
  });
  assert.equal(pickImage([img('flat', 0, false), img('pano', 0.001, true)], { lng: 0, lat: 0 }).id, 'pano');
  const ranked = rankImages([
    img('solo', 0.00001, true, 'solo'),
    img('c1', 0.00005, true, 'chain'),
    img('c2', 0.00010, true, 'chain'),
    img('c3', 0.00015, true, 'chain'),
    img('c4', 0.00020, true, 'chain'),
  ], { lng: 0, lat: 0 });
  assert.equal(ranked[0].sequence, 'chain');
  assert.ok(damp(0, 10, 5, 0.1) > 0);
});
