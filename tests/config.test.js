import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG, resolveMapillaryToken } from '../src/config.js';

test('default starting location is Times Square, New York City', () => {
  assert.equal(CONFIG.defaultLocation.name, 'Times Square, New York City');
  assert.equal(CONFIG.defaultLocation.lat, 40.757417);
  assert.equal(CONFIG.defaultLocation.lng, -73.985611);
});

test('search radii expand monotonically', () => {
  assert.ok(CONFIG.searchRadiiMetres.length >= 2);
  for (let i = 1; i < CONFIG.searchRadiiMetres.length; i += 1) {
    assert.ok(CONFIG.searchRadiiMetres[i] > CONFIG.searchRadiiMetres[i - 1]);
  }
});

test('resolveMapillaryToken reads URL query token when central token is empty', () => {
  const original = CONFIG.mapillaryToken;
  try {
    CONFIG.mapillaryToken = '';
    assert.equal(resolveMapillaryToken('?token=MLY|test123'), 'MLY|test123');
    CONFIG.mapillaryToken = 'MLY|central';
    assert.equal(resolveMapillaryToken('?token=MLY|test123'), 'MLY|central');
  } finally {
    CONFIG.mapillaryToken = original;
  }
});
