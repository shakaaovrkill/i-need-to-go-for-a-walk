import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SelectionMode,
  computeBoundingBox,
  detectionOverlapsSelection,
  fovFromZoom,
  mapSelectionToPanorama,
  rectToPolygon,
  screenToPanoramicCoords,
  simplifyPath,
} from '../src/selection.js';

test('SelectionMode exposes all four interactive selection methods', () => {
  assert.equal(SelectionMode.Freehand, 'freehand');
  assert.equal(SelectionMode.Polygon, 'polygon');
  assert.equal(SelectionMode.Rectangle, 'rectangle');
  assert.equal(SelectionMode.Brush, 'brush');
});

test('computeBoundingBox handles polygons, padding, and empty input', () => {
  assert.equal(computeBoundingBox([]), null);
  const bb = computeBoundingBox([{ x: 10, y: 20 }, { x: 50, y: 80 }], 5);
  assert.deepEqual(bb, {
    minX: 5,
    minY: 15,
    maxX: 55,
    maxY: 85,
    width: 50,
    height: 70,
    cx: 30,
    cy: 50,
  });
});

test('simplifyPath drops redundant clustered points and preserves endpoints', () => {
  const pts = [
    { x: 0, y: 0 },
    { x: 1, y: 0.5 },
    { x: 2, y: 0 },
    { x: 10, y: 0 },
    { x: 11, y: 1 },
    { x: 20, y: 0 },
  ];
  const out = simplifyPath(pts, 4);
  assert.deepEqual(out, [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 0 }]);
});

test('rectToPolygon orders corners cleanly regardless of drag direction', () => {
  const poly = rectToPolygon({ x: 100, y: 200 }, { x: 20, y: 40 });
  assert.deepEqual(poly, [
    { x: 20, y: 40 },
    { x: 100, y: 40 },
    { x: 100, y: 200 },
    { x: 20, y: 200 },
  ]);
});

test('fovFromZoom narrows field of view smoothly as zoom increases', () => {
  const wide = fovFromZoom(0, 16 / 9, true);
  const zoomed = fovFromZoom(1.5, 16 / 9, true);
  assert.ok(zoomed.hFovDeg < wide.hFovDeg);
  assert.ok(zoomed.vFovDeg < wide.vFovDeg);
  assert.ok(wide.hFovDeg > wide.vFovDeg);
});

test('screenToPanoramicCoords maps center ray and offsets accounting for bearing, pitch, and seam', () => {
  const center = screenToPanoramicCoords(640, 360, {
    width: 1280,
    height: 720,
    cameraBearing: 90,
    cameraPitch: 10,
    zoom: 0,
    imageCompass: 90,
    isPano: true,
  });
  assert.ok(Math.abs(center.worldBearing - 90) < 0.01);
  assert.ok(Math.abs(center.worldPitch - 10) < 0.01);
  assert.ok(Math.abs(center.basicX - 0.5) < 0.01);

  const right = screenToPanoramicCoords(960, 360, {
    width: 1280,
    height: 720,
    cameraBearing: 355,
    cameraPitch: 0,
    zoom: 0,
    imageCompass: 0,
    isPano: true,
  });
  assert.ok(right.worldBearing >= 0 && right.worldBearing < 60);
  assert.ok(right.basicX > 0.5);
});

test('mapSelectionToPanorama retains panoramic reference and handles seam wraparound', () => {
  const pts = rectToPolygon({ x: 520, y: 260 }, { x: 760, y: 460 });
  const bbox = computeBoundingBox(pts);
  const ref = mapSelectionToPanorama(pts, bbox, {
    imageId: 'img-42',
    imageCoords: { lat: 0.3192, lng: 32.5864 },
    imageCompass: 180,
    isPano: true,
    cameraBearing: 0,
    cameraPitch: 0,
    zoom: 0.5,
    width: 1280,
    height: 720,
  });
  assert.equal(ref.imageId, 'img-42');
  assert.equal(ref.basicBbox.wrapsSeam, true);
  assert.ok(ref.angularWidthDeg > 5);
  assert.ok(ref.viewportNormPoints.length === 4);
});

test('detectionOverlapsSelection supports normal boxes and panoramic seam wrapping', () => {
  const normal = { minX: 0.2, maxX: 0.4, minY: 0.3, maxY: 0.6, wrapsSeam: false };
  assert.equal(detectionOverlapsSelection({ xMin: 0.35, xMax: 0.5, yMin: 0.4, yMax: 0.5 }, normal), true);
  assert.equal(detectionOverlapsSelection({ xMin: 0.5, xMax: 0.7, yMin: 0.4, yMax: 0.5 }, normal), false);

  const wrapped = { minX: 0.92, maxX: 0.08, minY: 0.2, maxY: 0.8, wrapsSeam: true };
  assert.equal(detectionOverlapsSelection({ xMin: 0.01, xMax: 0.05, yMin: 0.4, yMax: 0.6 }, wrapped), true);
  assert.equal(detectionOverlapsSelection({ xMin: 0.95, xMax: 0.99, yMin: 0.4, yMax: 0.6 }, wrapped), true);
  assert.equal(detectionOverlapsSelection({ xMin: 0.4, xMax: 0.6, yMin: 0.4, yMax: 0.6 }, wrapped), false);
});
