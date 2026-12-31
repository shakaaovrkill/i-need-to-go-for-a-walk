import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG, resolveMapillaryToken } from '../src/config.js';

test('default starting location is Times Square, New York City', () => {
  assert.equal(CONFIG.defaultLocation.name, 'Times Square, New York City');
  assert.equal(CONFIG.defaultLocation.lat, 40.757417);
  assert.equal(CONFIG.defaultLocation.lng, -73.985611);
});

test('central public Mapillary client token is configured with MLY prefix', () => {
  assert.equal(typeof CONFIG.mapillaryToken, 'string');
  assert.ok(CONFIG.mapillaryToken.startsWith('MLY|'));
  assert.ok(CONFIG.mapillaryToken.length > 20);
});

test('walker pace sits in relaxed human strolling range (0.9-1.2 m/s)', () => {
  assert.ok(CONFIG.walker.cruiseSpeed >= 0.9 && CONFIG.walker.cruiseSpeed <= 1.2);
  assert.equal(CONFIG.walker.heightMetres, 1.75);
  assert.ok(CONFIG.walker.strideLength > 1.0);
});

test('config has no NPC or crowd settings left behind', () => {
  assert.equal('npcs' in CONFIG, false);
  assert.equal('crowd' in CONFIG, false);
});

test('search radii expand monotonically', () => {
  assert.ok(CONFIG.searchRadiiMetres.length >= 2);
  for (let i = 1; i < CONFIG.searchRadiiMetres.length; i += 1) {
    assert.ok(CONFIG.searchRadiiMetres[i] > CONFIG.searchRadiiMetres[i - 1]);
  }
});

test('resolveMapillaryToken prefers ?token= override and falls back to central config token', () => {
  const original = CONFIG.mapillaryToken;
  try {
    CONFIG.mapillaryToken = 'MLY|central';
    assert.equal(resolveMapillaryToken(''), 'MLY|central');
    assert.equal(resolveMapillaryToken('?token=MLY|override'), 'MLY|override');
    assert.equal(resolveMapillaryToken('?token=%20%20'), 'MLY|central');
    CONFIG.mapillaryToken = '';
    assert.equal(resolveMapillaryToken('?token=MLY|test123'), 'MLY|test123');
    assert.equal(resolveMapillaryToken(''), '');
  } finally {
    CONFIG.mapillaryToken = original;
  }
});
