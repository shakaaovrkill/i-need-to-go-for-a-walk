import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decodeMvtBounds,
  estimatePedestrianFromBounds,
  evaluatePedestrianAvoidance,
} from '../src/pedestrians.js';

// Minimal protobuf varint / zigzag encoder for testing MVT polygon decoding.
function encodeVarint(value) {
  const out = [];
  let v = value >>> 0;
  while (v > 0x7f) {
    out.push((v & 0x7f) | 0x80);
    v >>>= 7;
  }
  out.push(v);
  return out;
}

function encodeZigzag(n) {
  return encodeVarint(((n << 1) ^ (n >> 31)) >>> 0);
}

function lenField(fieldNum, bytes) {
  return [...encodeVarint((fieldNum << 3) | 2), ...encodeVarint(bytes.length), ...bytes];
}

function makeMvtPolygonBase64(x0, y0, x1, y1, extent = 4096) {
  const geom = [
    ...encodeVarint((1 << 3) | 1), // MoveTo(1)
    ...encodeZigzag(x0), ...encodeZigzag(y0),
    ...encodeVarint((3 << 3) | 2), // LineTo(3)
    ...encodeZigzag(x1 - x0), ...encodeZigzag(0),
    ...encodeZigzag(0), ...encodeZigzag(y1 - y0),
    ...encodeZigzag(x0 - x1), ...encodeZigzag(0),
    ...encodeVarint((1 << 3) | 7), // ClosePath(1)
  ];
  const feature = [
    ...encodeVarint((3 << 3) | 0), ...encodeVarint(3), // type = POLYGON
    ...lenField(4, geom),
  ];
  const layer = [
    ...encodeVarint((5 << 3) | 0), ...encodeVarint(extent),
    ...lenField(2, feature),
  ];
  const tile = lenField(3, layer);
  return Buffer.from(tile).toString('base64');
}

test('decodeMvtBounds decodes valid MVT polygon payloads into normalized [0..1] bounds', () => {
  const b64 = makeMvtPolygonBase64(1945, 1638, 2150, 2662, 4096);
  const bounds = decodeMvtBounds(b64);
  assert.ok(bounds);
  assert.ok(Math.abs(bounds.cx - 0.5) < 0.01);
  assert.ok(bounds.height > 0.24 && bounds.height < 0.26);
  assert.ok(bounds.width > 0.04 && bounds.width < 0.06);
});

test('decodeMvtBounds returns null cleanly for empty or malformed inputs', () => {
  assert.equal(decodeMvtBounds(''), null);
  assert.equal(decodeMvtBounds(null), null);
  assert.equal(decodeMvtBounds('not-valid-mvt'), null);
});

test('estimatePedestrianFromBounds computes bearing & monocular distance estimate', () => {
  const est = estimatePedestrianFromBounds(
    { cx: 0.5, cy: 0.55, width: 0.05, height: 0.14 },
    { compassAngle: 90, isPano: true },
  );
  assert.ok(est);
  assert.ok(Math.abs(est.worldBearing - 90) < 0.5);
  assert.ok(est.estDistance > 2 && est.estDistance < 12);
  assert.equal(est.isEstimate, true);

  // Tiny distant figure ignored.
  assert.equal(estimatePedestrianFromBounds({ cx: 0.5, cy: 0.5, width: 0.01, height: 0.02 }), null);
});

test('evaluatePedestrianAvoidance chooses none, sidestep, slow_pass, and brief_interaction with sticky side', () => {
  // No one ahead (behind the walker).
  assert.equal(
    evaluatePedestrianAvoidance([{ worldBearing: 180, estDistance: 2.5 }], 0).situation,
    'none',
  );

  // Distant person slightly to the right -> drift left gently.
  const far = evaluatePedestrianAvoidance([{ worldBearing: 6, estDistance: 7.0 }], 0, 0);
  assert.equal(far.situation, 'sidestep');
  assert.equal(far.side, -1);
  assert.ok(far.lateralOffset < 0);

  // Closer person on left, but previousSide=+1 keeps passing side sticky to avoid jitter.
  const close = evaluatePedestrianAvoidance([{ worldBearing: 355, estDistance: 3.8 }], 0, -1);
  assert.equal(close.situation, 'slow_pass');
  assert.equal(close.side, -1);
  assert.ok(close.speedFactor < 0.8);

  // Very close person almost directly ahead -> brief polite interaction pause.
  const veryClose = evaluatePedestrianAvoidance([{ worldBearing: 4, estDistance: 2.2 }], 0, 0);
  assert.equal(veryClose.situation, 'brief_interaction');
  assert.equal(veryClose.speedFactor, 0);
});
