import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyDetectionLabel, decodeMvtBounds } from '../src/detections.js';

function writeVarint(value) {
  const out = [];
  let v = value >>> 0;
  while (v >= 0x80) {
    out.push((v & 0x7f) | 0x80);
    v >>>= 7;
  }
  out.push(v);
  return out;
}

function zigzagEncode(n) {
  return ((n << 1) ^ (n >> 31)) >>> 0;
}

function lenField(fieldNo, bytes) {
  return [...writeVarint((fieldNo << 3) | 2), ...writeVarint(bytes.length), ...bytes];
}

function encodeTestMvtRect(x1, y1, x2, y2, extent = 1000) {
  const geom = [
    ...writeVarint((1 << 3) | 1), // MoveTo count=1
    ...writeVarint(zigzagEncode(x1)), ...writeVarint(zigzagEncode(y1)),
    ...writeVarint((2 << 3) | 2), // LineTo count=2
    ...writeVarint(zigzagEncode(x2 - x1)), ...writeVarint(zigzagEncode(0)),
    ...writeVarint(zigzagEncode(0)), ...writeVarint(zigzagEncode(y2 - y1)),
  ];
  const feature = lenField(4, geom);
  const layer = [
    ...lenField(2, feature),
    ...writeVarint((5 << 3) | 0), ...writeVarint(extent),
  ];
  const tile = lenField(3, layer);
  return Buffer.from(tile).toString('base64');
}

test('classifyDetectionLabel strictly hides humans and licence plates for privacy', () => {
  assert.equal(classifyDetectionLabel('human--person--individual'), null);
  assert.equal(classifyDetectionLabel('object--vehicle--license-plate'), null);
  assert.equal(classifyDetectionLabel('object--vehicle--licence-plate'), null);
});

test('classifyDetectionLabel groups vehicles, billboards, signage, and buildings', () => {
  assert.deepEqual(classifyDetectionLabel('object--vehicle--car'), { group: 'vehicle', label: 'Car' });
  assert.deepEqual(classifyDetectionLabel('object--vehicle--bus'), { group: 'vehicle', label: 'Bus' });
  assert.deepEqual(classifyDetectionLabel('object--billboard'), { group: 'billboard', label: 'Billboard' });
  assert.deepEqual(classifyDetectionLabel('object--sign--store-sign'), { group: 'sign', label: 'Shop Sign' });
  assert.deepEqual(classifyDetectionLabel('construction--structure--building'), { group: 'building', label: 'Building' });
});

test('decodeMvtBounds extracts normalized [0..1] bounding box from base64 MVT geometry', () => {
  const payload = encodeTestMvtRect(250, 100, 750, 600, 1000);
  const bounds = decodeMvtBounds(payload);
  assert.deepEqual(bounds, {
    xMin: 0.25,
    xMax: 0.75,
    yMin: 0.1,
    yMax: 0.6,
  });
  assert.equal(decodeMvtBounds(''), null);
  assert.equal(decodeMvtBounds('invalid-base64!!!'), null);
});
