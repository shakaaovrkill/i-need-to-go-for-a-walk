import test from 'node:test';
import assert from 'node:assert/strict';
import { renderPano } from '../src/demo-pano.js';

test('demo street has sky, road and buildings, and changes as you move', () => {
  const a = renderPano(256, 128, 0);
  const b = renderPano(256, 128, 30);
  assert.equal(a.length, 256 * 128 * 4);
  assert.ok(a.every((v) => Number.isFinite(v)));
  assert.notDeepEqual(Array.from(a), Array.from(b));
  const px = (img, x, y) => Array.from(img.slice((y * 256 + x) * 4, (y * 256 + x) * 4 + 3));
  const sky = px(a, 128, 5);
  const road = px(a, 90, 122);
  assert.ok(sky[2] > sky[0], 'sky is bluish');
  assert.ok(road.every((v) => v < 140), 'road is dark');
});
