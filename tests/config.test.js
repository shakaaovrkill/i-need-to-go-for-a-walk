import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG, EXPLORATION_SETTINGS, resolveMapillaryToken } from '../src/config.js';

test('default starting location is Times Square and Serena Hotel Kampala preset exists', () => {
  assert.equal(CONFIG.defaultLocation.name, 'Times Square, New York City');
  assert.equal(CONFIG.defaultLocation.lat, 40.757417);
  assert.equal(CONFIG.defaultLocation.lng, -73.985611);
  assert.ok(CONFIG.locations.some((loc) => loc.name.includes('Serena Hotel, Kampala')));
});

test('EXPLORATION_SETTINGS separates exploration radius from discovery proximity and preload', () => {
  assert.equal(EXPLORATION_SETTINGS.defaultRadius, 500);
  assert.deepEqual(EXPLORATION_SETTINGS.allowedRadii, [250, 500, 1000, 2000]);
  assert.equal(EXPLORATION_SETTINGS.buildingDiscoveryRadius, 75);
  assert.equal(EXPLORATION_SETTINGS.buildingPreloadRadius, 200);
  assert.equal(EXPLORATION_SETTINGS.automaticDiscovery, true);
  assert.equal(EXPLORATION_SETTINGS.requireCameraVisibility, true);
  assert.ok(EXPLORATION_SETTINGS.buildingDiscoveryRadius < EXPLORATION_SETTINGS.buildingPreloadRadius);
  assert.ok(EXPLORATION_SETTINGS.buildingPreloadRadius < EXPLORATION_SETTINGS.defaultRadius);
});

test('config has no character, walking, or NPC settings', () => {
  assert.equal('walker' in CONFIG, false);
  assert.equal('npcs' in CONFIG, false);
  assert.equal('pedestrians' in CONFIG, false);
});

test('central public Mapillary client token is configured with MLY prefix', () => {
  assert.equal(typeof CONFIG.mapillaryToken, 'string');
  assert.ok(CONFIG.mapillaryToken.startsWith('MLY|'));
});

test('resolveMapillaryToken prefers ?token= override and falls back to central config token', () => {
  const original = CONFIG.mapillaryToken;
  try {
    CONFIG.mapillaryToken = 'MLY|central';
    assert.equal(resolveMapillaryToken(''), 'MLY|central');
    assert.equal(resolveMapillaryToken('?token=MLY|override'), 'MLY|override');
    assert.equal(resolveMapillaryToken('?token=%20%20'), 'MLY|central');
  } finally {
    CONFIG.mapillaryToken = original;
  }
});
