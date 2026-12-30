import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ahead, angleDiff, bearingBetween, parseLatLng, pickImage, toMetres, walkDirection,
} from '../src/geo.js';

test('ahead moves north and east', () => {
  const start = { lng: 0, lat: 0 };
  assert.ok(ahead(start, 0, 10).lat > 0);
  assert.ok(ahead(start, 90, 10).lng > 0);
});

test('toMetres undoes ahead', () => {
  const origin = { lng: -0.12, lat: 51.5 };
  const p = toMetres(origin, ahead(origin, 90, 25));
  assert.ok(Math.abs(p.x - 25) < 0.01 && Math.abs(p.y) < 0.01);
});

test('angleDiff wraps around north', () => {
  assert.equal(angleDiff(350, 10), 20);
  assert.equal(angleDiff(0, 180), 180);
});

test('bearingBetween', () => {
  assert.equal(Math.round(bearingBetween({ x: 0, y: 0 }, { x: 0, y: 5 })), 0);
  assert.equal(Math.round(bearingBetween({ x: 0, y: 0 }, { x: 5, y: 0 })), 90);
  assert.equal(Math.round(bearingBetween({ x: 0, y: 0 }, { x: 0, y: -5 })), 180);
});

test('walkDirection: forward goes next when facing the way the photos go', () => {
  assert.equal(walkDirection(10, 0, true), 'next');
  assert.equal(walkDirection(10, 0, false), 'prev');
  assert.equal(walkDirection(180, 0, true), 'prev');
  assert.equal(walkDirection(180, 0, false), 'next');
});

test('parseLatLng', () => {
  assert.deepEqual(parseLatLng(' 51.5, -0.12 '), { lat: 51.5, lng: -0.12 });
  assert.equal(parseLatLng('123456789'), null);
  assert.equal(parseLatLng('95, 0'), null);
});

test('pickImage prefers 360 photos', () => {
  const img = (id, lng, is_pano) => ({ id, is_pano, computed_geometry: { coordinates: [lng, 0] } });
  const got = pickImage([img('flat', 0, false), img('pano', 0.001, true)], { lng: 0, lat: 0 });
  assert.equal(got.id, 'pano');
});
