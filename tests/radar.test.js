import test from 'node:test';
import assert from 'node:assert/strict';
import { clusterMinimapPlaces } from '../src/radar.js';

test('clusterMinimapPlaces preserves highest tier priority when grouping close markers', () => {
  const places = [
    { id: 'c1', name: 'Local Shop', tier: 'commercial', x: 50, y: 50, infoScore: 2 },
    { id: 'l1', name: 'Grand Hotel', tier: 'landmark', x: 52, y: 51, infoScore: 5 },
    { id: 'i1', name: 'Central Bank', tier: 'institution', x: 54, y: 52, infoScore: 4 },
    { id: 'c2', name: 'Far Café', tier: 'commercial', x: 120, y: 120, infoScore: 3 },
  ];
  const clusters = clusterMinimapPlaces(places, (p) => ({ x: p.x, y: p.y }), { minGapPx: 10, maxItems: 10 });
  assert.equal(clusters.length, 2);
  assert.equal(clusters[0].tier, 'institution');
  assert.equal(clusters[0].places.length, 3);
  assert.equal(clusters[1].tier, 'commercial');
  assert.equal(clusters[1].places.length, 1);
});

test('clusterMinimapPlaces respects maxItems cap and prioritises institutions before commercial POIs', () => {
  const places = [
    { id: 'c1', tier: 'commercial', x: 10, y: 10 },
    { id: 'c2', tier: 'commercial', x: 40, y: 40 },
    { id: 'i1', tier: 'institution', x: 80, y: 80 },
  ];
  const clusters = clusterMinimapPlaces(places, (p) => ({ x: p.x, y: p.y }), { minGapPx: 8, maxItems: 2 });
  assert.equal(clusters.length, 2);
  assert.equal(clusters[0].tier, 'institution');
  assert.equal(clusters[1].tier, 'commercial');
});
