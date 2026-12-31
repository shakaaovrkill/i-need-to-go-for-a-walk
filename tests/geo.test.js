import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ahead,
  angleDiff,
  bboxAround,
  bearingBetween,
  bearingBetweenLngLat,
  bearingToYawRad,
  classifyRelativeTurn,
  damp,
  distanceMetres,
  fromMetres,
  lerpAngle,
  localToReferenceEnu,
  parseLatLng,
  pickImage,
  rankImages,
  rotateToward,
  shortestAngleDelta,
  toMetres,
  walkDirection,
} from '../src/geo.js';

test('ahead moves north and east', () => {
  const start = { lng: 0, lat: 0 };
  assert.ok(ahead(start, 0, 10).lat > 0);
  assert.ok(ahead(start, 90, 10).lng > 0);
});

test('toMetres and fromMetres are inverse operations at street scale', () => {
  const origin = { lng: -73.985611, lat: 40.757417 };
  const p = toMetres(origin, ahead(origin, 90, 25));
  assert.ok(Math.abs(p.x - 25) < 0.01 && Math.abs(p.y) < 0.01);

  const roundTrip = fromMetres(origin, { x: 18, y: -12 });
  const back = toMetres(origin, roundTrip);
  assert.ok(Math.abs(back.x - 18) < 0.01);
  assert.ok(Math.abs(back.y + 12) < 0.01);
});

test('localToReferenceEnu adds origin and local offset once without double transform', () => {
  const originEnu = [10.5, -20.25, 1.5];
  const world = localToReferenceEnu(originEnu, { x: 3.0, y: 4.5, z: 0 }, 0.02);
  assert.deepEqual(world, [13.5, -15.75, 1.52]);
});

test('distanceMetres measures short distances accurately', () => {
  const ts = { lat: 40.757417, lng: -73.985611 };
  const moved = ahead(ts, 45, 50);
  assert.ok(Math.abs(distanceMetres(ts, moved) - 50) < 0.1);
});

test('angleDiff wraps around north', () => {
  assert.equal(angleDiff(350, 10), 20);
  assert.equal(angleDiff(0, 180), 180);
});

test('shortestAngleDelta returns range (-180, 180] and takes shortest arc', () => {
  assert.equal(shortestAngleDelta(350, 10), 20);
  assert.equal(shortestAngleDelta(10, 350), -20);
  assert.equal(shortestAngleDelta(0, 180), 180);
  assert.equal(lerpAngle(350, 10, 0.5), 0);
  assert.equal(lerpAngle(10, 350, 0.5), 0);
});

test('rotateToward rotates smoothly across 0/360 and snaps within step', () => {
  assert.equal(rotateToward(350, 20, 15), 5);
  assert.equal(rotateToward(10, 350, 30), 350);
  assert.equal(rotateToward(0, 180, 45), 45);
});

test('bearingToYawRad maps clockwise geographic bearings to right-handed +Z yaw', () => {
  assert.ok(Math.abs(bearingToYawRad(0)) < 1e-9);
  assert.ok(Math.abs(bearingToYawRad(90) + Math.PI / 2) < 1e-9);
  assert.ok(Math.abs(bearingToYawRad(180) + Math.PI) < 1e-9);
  assert.ok(Math.abs(bearingToYawRad(270) + (3 * Math.PI) / 2) < 1e-9);
});

test('bearingBetween and bearingBetweenLngLat align with compass axes', () => {
  assert.equal(Math.round(bearingBetween({ x: 0, y: 0 }, { x: 0, y: 5 })), 0);
  assert.equal(Math.round(bearingBetween({ x: 0, y: 0 }, { x: 5, y: 0 })), 90);
  assert.equal(Math.round(bearingBetween({ x: 0, y: 0 }, { x: 0, y: -5 })), 180);

  const origin = { lat: 40.757417, lng: -73.985611 };
  assert.ok(Math.abs(bearingBetweenLngLat(origin, ahead(origin, 90, 30)) - 90) < 0.2);
  assert.ok(Math.abs(bearingBetweenLngLat(origin, ahead(origin, 225, 30)) - 225) < 0.2);
});

test('classifyRelativeTurn categorises straight, left, right, and back', () => {
  assert.equal(classifyRelativeTurn(0, 10), 'straight');
  assert.equal(classifyRelativeTurn(0, 350), 'straight');
  assert.equal(classifyRelativeTurn(0, 270), 'left');
  assert.equal(classifyRelativeTurn(0, 90), 'right');
  assert.equal(classifyRelativeTurn(0, 180), 'back');
});

test('walkDirection: forward goes next when facing the way the photos go', () => {
  assert.equal(walkDirection(10, 0, true), 'next');
  assert.equal(walkDirection(10, 0, false), 'prev');
  assert.equal(walkDirection(180, 0, true), 'prev');
  assert.equal(walkDirection(180, 0, false), 'next');
});

test('parseLatLng', () => {
  assert.deepEqual(parseLatLng(' 51.5, -0.12 '), { lat: 51.5, lng: -0.12 });
  assert.deepEqual(parseLatLng('40.757417, -73.985611'), { lat: 40.757417, lng: -73.985611 });
  assert.equal(parseLatLng('123456789'), null);
  assert.equal(parseLatLng('95, 0'), null);
});

test('bboxAround outputs minLon,minLat,maxLon,maxLat ordered correctly', () => {
  const parts = bboxAround({ lat: 40.757417, lng: -73.985611 }, 100).split(',').map(Number);
  assert.equal(parts.length, 4);
  assert.ok(parts[0] < -73.985611 && parts[2] > -73.985611);
  assert.ok(parts[1] < 40.757417 && parts[3] > 40.757417);
});

test('pickImage prefers 360 photos', () => {
  const img = (id, lng, is_pano) => ({ id, is_pano, computed_geometry: { coordinates: [lng, 0] } });
  const got = pickImage([img('flat', 0, false), img('pano', 0.001, true)], { lng: 0, lat: 0 });
  assert.equal(got.id, 'pano');
});

test('rankImages favours connected sequences among 360 photos', () => {
  const img = (id, lng, sequence) => ({
    id, is_pano: true, sequence, computed_geometry: { coordinates: [lng, 0] },
  });
  const pool = [
    img('solo', 0.00001, 'seq-solo'),
    img('chain-1', 0.00005, 'seq-chain'),
    img('chain-2', 0.00010, 'seq-chain'),
    img('chain-3', 0.00015, 'seq-chain'),
    img('chain-4', 0.00020, 'seq-chain'),
  ];
  const ranked = rankImages(pool, { lng: 0, lat: 0 });
  assert.equal(ranked[0].sequence, 'seq-chain');
});

test('damp moves smoothly toward target', () => {
  const v = damp(0, 10, 5, 0.1);
  assert.ok(v > 0 && v < 10);
});
