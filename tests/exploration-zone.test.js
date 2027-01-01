import test from 'node:test';
import assert from 'node:assert/strict';
import { ExplorationZone } from '../src/exploration-zone.js';
import { ahead } from '../src/geo.js';

const KAMPALA_SERENA = { name: 'Serena Hotel, Kampala', lat: 0.3192287, lng: 32.586366 };

test('creates circular Haversine boundary defaulting to 500 m', () => {
  const zone = new ExplorationZone(KAMPALA_SERENA);
  assert.equal(zone.radiusMetres, 500);
  assert.equal(zone.contains(KAMPALA_SERENA), true);
  assert.equal(zone.contains(ahead(KAMPALA_SERENA, 45, 480)), true);
  assert.equal(zone.contains(ahead(KAMPALA_SERENA, 45, 520)), false);
});

test('detects edge approach and expands smoothly while preserving origin and dismissals', () => {
  const zone = new ExplorationZone(KAMPALA_SERENA, 500);
  zone.markDiscovered('hotel-1');
  zone.dismiss('shop-2');

  assert.equal(zone.shouldPromptExpand(ahead(KAMPALA_SERENA, 0, 200)), false);
  assert.equal(zone.shouldPromptExpand(ahead(KAMPALA_SERENA, 0, 445)), true);
  assert.equal(zone.nextLargerRadius(), 1000);

  zone.dismissEdgePrompt();
  assert.equal(zone.shouldPromptExpand(ahead(KAMPALA_SERENA, 0, 445)), false);

  const change = zone.expandToNextTier();
  assert.equal(change.changed, true);
  assert.equal(change.expanded, true);
  assert.equal(zone.radiusMetres, 1000);
  assert.equal(zone.origin.lat, KAMPALA_SERENA.lat);
  assert.equal(zone.discoveredIds.has('hotel-1'), true);
  assert.equal(zone.isDismissed('shop-2'), true);
  assert.equal(zone.nextLargerRadius(), 2000);
  assert.equal(zone.shouldPromptExpand(ahead(KAMPALA_SERENA, 0, 445)), false);
});

test('supports all allowed radii and caps nextLargerRadius cleanly at 2 km', () => {
  const zone = new ExplorationZone(KAMPALA_SERENA, 250);
  assert.equal(zone.nextLargerRadius(), 500);
  zone.setRadius(2000);
  assert.equal(zone.radiusMetres, 2000);
  assert.equal(zone.nextLargerRadius(), null);
});
