import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateIntersectionPrompt, extractMajorIntersections } from '../src/roads.js';

const mockOverpass = {
  elements: [
    {
      type: 'way',
      id: 1,
      tags: { highway: 'primary', name: 'Broadway' },
      nodes: [100, 200, 300],
      geometry: [
        { lat: 40.7570, lon: -73.9860 },
        { lat: 40.7574, lon: -73.9856 },
        { lat: 40.7578, lon: -73.9852 },
      ],
    },
    {
      type: 'way',
      id: 2,
      tags: { highway: 'secondary', name: 'West 44th Street' },
      nodes: [400, 200, 500],
      geometry: [
        { lat: 40.7575, lon: -73.9862 },
        { lat: 40.7574, lon: -73.9856 },
        { lat: 40.7573, lon: -73.9850 },
      ],
    },
    {
      // Split segment of the same road should NOT count as a crossing.
      type: 'way',
      id: 3,
      tags: { highway: 'primary', name: 'Broadway' },
      nodes: [300, 600],
      geometry: [
        { lat: 40.7578, lon: -73.9852 },
        { lat: 40.7582, lon: -73.9848 },
      ],
    },
  ],
};

test('extractMajorIntersections finds genuine crossings and ignores split same-name ways', () => {
  const result = extractMajorIntersections(mockOverpass);
  assert.equal(result.length, 1);
  assert.equal(result[0].id, 'osm-200');
  assert.deepEqual(result[0].names.sort(), ['Broadway', 'West 44th Street']);
  assert.equal(result[0].isMajor, true);
  assert.equal(result[0].source, 'osm');
});

test('evaluateIntersectionPrompt skips single-option stretches and enforces cooldown', () => {
  const intersections = extractMajorIntersections(mockOverpass);
  const single = evaluateIntersectionPrompt({
    coords: { lat: 40.7574, lng: -73.9856 },
    intersections,
    navOptions: [{ kind: 'straight', bearing: 0 }],
    askedIds: new Set(),
    distanceWalked: 50,
    lastPromptDistance: 0,
  });
  assert.equal(single.ask, false);
  assert.equal(single.reason, 'single-option');

  const cooldown = evaluateIntersectionPrompt({
    coords: { lat: 40.7574, lng: -73.9856 },
    intersections,
    navOptions: [{ kind: 'straight', bearing: 0 }, { kind: 'left', bearing: 270 }],
    askedIds: new Set(),
    distanceWalked: 15,
    lastPromptDistance: 5,
    cooldownMetres: 26,
  });
  assert.equal(cooldown.ask, false);
  assert.equal(cooldown.reason, 'cooldown');
});

test('evaluateIntersectionPrompt asks once per genuine OSM junction', () => {
  const intersections = extractMajorIntersections(mockOverpass);
  const navOptions = [{ kind: 'straight', bearing: 0 }, { kind: 'left', bearing: 270 }];
  const askedIds = new Set();

  const first = evaluateIntersectionPrompt({
    coords: { lat: 40.7574, lng: -73.9856 },
    intersections,
    navOptions,
    askedIds,
    distanceWalked: 40,
    lastPromptDistance: -100,
  });
  assert.equal(first.ask, true);
  assert.equal(first.id, 'osm-200');
  assert.equal(first.source, 'osm');
  assert.equal(first.label, 'Broadway & West 44th Street');

  askedIds.add(first.id);
  const second = evaluateIntersectionPrompt({
    coords: { lat: 40.7574, lng: -73.9856 },
    intersections,
    navOptions,
    askedIds,
    distanceWalked: 100,
    lastPromptDistance: 40,
  });
  // Falls back cleanly only if a fresh lateral branch exists at a new bucket,
  // but here it does not re-ask the OSM id.
  assert.notEqual(second.id, 'osm-200');
});

test('evaluateIntersectionPrompt uses documented spatial fallback when OSM list is empty', () => {
  const navOptions = [{ kind: 'straight', bearing: 0 }, { kind: 'right', bearing: 90 }];
  const askedIds = new Set();
  const res = evaluateIntersectionPrompt({
    coords: { lat: 40.75741, lng: -73.98561 },
    intersections: [],
    navOptions,
    askedIds,
    distanceWalked: 50,
    lastPromptDistance: -100,
  });
  assert.equal(res.ask, true);
  assert.equal(res.source, 'mapillary-spatial-fallback');
  askedIds.add(res.id);

  const repeat = evaluateIntersectionPrompt({
    coords: { lat: 40.75741, lng: -73.98561 },
    intersections: [],
    navOptions,
    askedIds,
    distanceWalked: 120,
    lastPromptDistance: 50,
  });
  assert.equal(repeat.ask, false);
  assert.equal(repeat.reason, 'already-asked');
});
