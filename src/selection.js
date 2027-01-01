// Interactive selection & mask tool + panoramic coordinate projection.
// Pure geometry helpers are exported separately so they run in Node unit tests.
//
// Preserves the exact underlying Mapillary panoramic coordinates (bearing, tilt,
// zoom/FOV, basic [0..1, 0..1]) at the moment the user selects a region so rotating
// the camera afterwards never invalidates or drifts the active research reference.
import { normDeg, shortestAngleDelta } from './geo.js';

export const SelectionMode = Object.freeze({
  Freehand: 'freehand',
  Polygon: 'polygon',
  Rectangle: 'rectangle',
  Brush: 'brush',
});

/** Compute screen-space bounding box `{ minX, minY, maxX, maxY, width, height, cx, cy }`. */
export function computeBoundingBox(points, pad = 0) {
  if (!Array.isArray(points) || points.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    if (!Number.isFinite(p?.x) || !Number.isFinite(p?.y)) continue;
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  if (!Number.isFinite(minX)) return null;
  minX -= pad;
  minY -= pad;
  maxX += pad;
  maxY += pad;
  return {
    minX,
    minY,
    maxX,
    maxY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
    cx: (minX + maxX) * 0.5,
    cy: (minY + maxY) * 0.5,
  };
}

/** Simplify consecutive points closer than `minDistPx` to keep polygons lightweight. */
export function simplifyPath(points, minDistPx = 3) {
  if (!Array.isArray(points) || points.length <= 2) return points ? [...points] : [];
  const out = [points[0]];
  let last = points[0];
  for (let i = 1; i < points.length - 1; i += 1) {
    const p = points[i];
    if (Math.hypot(p.x - last.x, p.y - last.y) >= minDistPx) {
      out.push(p);
      last = p;
    }
  }
  out.push(points[points.length - 1]);
  return out;
}

/** Turn a rectangle corner pair into a closed 4-corner polygon. */
export function rectToPolygon(start, end) {
  const minX = Math.min(start.x, end.x);
  const maxX = Math.max(start.x, end.x);
  const minY = Math.min(start.y, end.y);
  const maxY = Math.max(start.y, end.y);
  return [
    { x: minX, y: minY },
    { x: maxX, y: minY },
    { x: maxX, y: maxY },
    { x: minX, y: maxY },
  ];
}

/** Approximate horizontal & vertical FOV (degrees) from MapillaryJS zoom level (0..3). */
export function fovFromZoom(zoom = 0, aspect = 16 / 9, isPano = true) {
  const baseVertical = isPano ? 68 : 52;
  const scale = Math.pow(2, -Math.max(0, Math.min(3.5, zoom)));
  const vFov = Math.max(14, Math.min(100, baseVertical * scale));
  const vRad = (vFov * Math.PI) / 180;
  const hFov = Math.min(140, (2 * Math.atan(Math.tan(vRad * 0.5) * Math.max(0.5, aspect)) * 180) / Math.PI);
  return { hFovDeg: hFov, vFovDeg: vFov };
}

/**
 * Translate viewport pixel coordinates `(x, y)` back into:
 *   - `worldBearing` (deg clockwise from North)
 *   - `worldPitch` (deg above/below horizon)
 *   - `basicX`, `basicY` (normalized [0..1, 0..1] Mapillary equirectangular/basic image coordinates)
 *
 * Uses rectilinear ray-casting through the virtual camera plane so panoramic distortion,
 * aspect ratio, zoom, tilt, and compass rotation are accounted for accurately.
 */
export function screenToPanoramicCoords(screenX, screenY, {
  width = 1280,
  height = 720,
  cameraBearing = 0,
  cameraPitch = 0,
  zoom = 0,
  imageCompass = 0,
  isPano = true,
} = {}) {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const aspect = w / h;
  const { hFovDeg, vFovDeg } = fovFromZoom(zoom, aspect, isPano);

  // Normalized device coordinates in [-1, 1] (+x right, +y up).
  const ndcX = (screenX / w) * 2 - 1;
  const ndcY = 1 - (screenY / h) * 2;

  const halfH = ((hFovDeg * 0.5) * Math.PI) / 180;
  const halfV = ((vFovDeg * 0.5) * Math.PI) / 180;

  // Tangent ray in camera space (+Z forward, +X right, +Y up).
  const rx = ndcX * Math.tan(halfH);
  const ry = ndcY * Math.tan(halfV);
  const rz = 1.0;

  // Apply pitch (rotation around X) to align with horizon.
  const pRad = (cameraPitch * Math.PI) / 180;
  const cosP = Math.cos(pRad);
  const sinP = Math.sin(pRad);
  const wy = ry * cosP + rz * sinP;
  const wz = -ry * sinP + rz * cosP;

  const yawOffsetDeg = (Math.atan2(rx, Math.max(1e-6, wz)) * 180) / Math.PI;
  const worldBearing = normDeg(cameraBearing + yawOffsetDeg);
  const horiz = Math.hypot(rx, wz);
  const worldPitch = (Math.atan2(wy, Math.max(1e-6, horiz)) * 180) / Math.PI;

  // Map world bearing & pitch to Mapillary equirectangular basic coordinates [0..1, 0..1].
  let basicX;
  let basicY;
  if (isPano) {
    const relFromImageCenter = shortestAngleDelta(imageCompass, worldBearing);
    basicX = ((0.5 + relFromImageCenter / 360) % 1 + 1) % 1;
    basicY = Math.max(0, Math.min(1, 0.5 - worldPitch / 180));
  } else {
    basicX = Math.max(0, Math.min(1, screenX / w));
    basicY = Math.max(0, Math.min(1, screenY / h));
  }

  return { worldBearing, worldPitch, basicX, basicY };
}

/**
 * Convert a screen-space bounding box into a complete panoramic selection reference
 * that survives subsequent camera pans/zooms.
 */
export function mapSelectionToPanorama(points, bbox, cameraSnapshot, brushRadius = 0) {
  const w = cameraSnapshot.width || 1280;
  const h = cameraSnapshot.height || 720;
  const center = screenToPanoramicCoords(bbox.cx, bbox.cy, cameraSnapshot);
  const tl = screenToPanoramicCoords(bbox.minX, bbox.minY, cameraSnapshot);
  const br = screenToPanoramicCoords(bbox.maxX, bbox.maxY, cameraSnapshot);

  // Compute wrapped horizontal angular span safely across North / 0° seam.
  const angularWidthDeg = Math.max(1, Math.abs(shortestAngleDelta(tl.worldBearing, br.worldBearing)));
  const angularHeightDeg = Math.max(1, Math.abs(tl.worldPitch - br.worldPitch));

  // Normalize basic bounding box (handling wraparound across 0/1 seam cleanly).
  const basicMinX = Math.min(tl.basicX, br.basicX);
  const basicMaxX = Math.max(tl.basicX, br.basicX);
  const wrapsSeam = (basicMaxX - basicMinX) > 0.5;
  const basicBbox = {
    minX: wrapsSeam ? basicMaxX : basicMinX,
    maxX: wrapsSeam ? basicMinX : basicMaxX,
    minY: Math.min(tl.basicY, br.basicY),
    maxY: Math.max(tl.basicY, br.basicY),
    wrapsSeam,
  };

  return {
    id: `sel-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    imageId: cameraSnapshot.imageId ?? null,
    imageCoords: cameraSnapshot.imageCoords ? { ...cameraSnapshot.imageCoords } : null,
    imageCompass: cameraSnapshot.imageCompass ?? 0,
    isPano: Boolean(cameraSnapshot.isPano),
    cameraSnapshot: {
      width: w,
      height: h,
      bearing: cameraSnapshot.cameraBearing ?? 0,
      pitch: cameraSnapshot.cameraPitch ?? 0,
      zoom: cameraSnapshot.zoom ?? 0,
    },
    screenBbox: { ...bbox },
    viewportNormPoints: points.map((p) => ({ x: p.x / w, y: p.y / h })),
    brushRadius,
    worldBearing: center.worldBearing,
    worldPitch: center.worldPitch,
    angularWidthDeg,
    angularHeightDeg,
    basicCenter: { x: center.basicX, y: center.basicY },
    basicBbox,
    createdAt: new Date().toISOString(),
  };
}

/** Check whether a normalized Mapillary detection bbox overlaps a panoramic selection bbox. */
export function detectionOverlapsSelection(detBounds, selBasicBbox) {
  if (!detBounds || !selBasicBbox) return false;
  const yOverlap = !(detBounds.yMax < selBasicBbox.minY || detBounds.yMin > selBasicBbox.maxY);
  if (!yOverlap) return false;
  if (!selBasicBbox.wrapsSeam) {
    return !(detBounds.xMax < selBasicBbox.minX || detBounds.xMin > selBasicBbox.maxX);
  }
  // Seam wrap case: selection covers [minX..1] U [0..maxX].
  return detBounds.xMax >= selBasicBbox.minX || detBounds.xMin <= selBasicBbox.maxX;
}

/**
 * Safely extract a cropped canvas from the live WebGL viewer canvas for OCR/QR.
 * Returns `{ canvas, tainted: boolean, error?: string }`.
 */
export function extractCropFromCanvas(sourceCanvas, bbox, maxWidth = 1280) {
  if (!sourceCanvas || !bbox || typeof document === 'undefined') {
    return { canvas: null, tainted: false, error: 'Canvas unavailable' };
  }
  try {
    const rect = sourceCanvas.getBoundingClientRect?.() ?? {
      width: sourceCanvas.width || 1,
      height: sourceCanvas.height || 1,
    };
    const scaleX = sourceCanvas.width / Math.max(1, rect.width);
    const scaleY = sourceCanvas.height / Math.max(1, rect.height);

    const sx = Math.max(0, Math.floor(bbox.minX * scaleX));
    const sy = Math.max(0, Math.floor(bbox.minY * scaleY));
    const sw = Math.max(8, Math.min(sourceCanvas.width - sx, Math.ceil(bbox.width * scaleX)));
    const sh = Math.max(8, Math.min(sourceCanvas.height - sy, Math.ceil(bbox.height * scaleY)));

    const outScale = sw > maxWidth ? maxWidth / sw : (sw < 360 ? Math.min(2.2, 360 / sw) : 1);
    const out = document.createElement('canvas');
    out.width = Math.max(16, Math.round(sw * outScale));
    out.height = Math.max(16, Math.round(sh * outScale));

    const ctx = out.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(sourceCanvas, sx, sy, sw, sh, 0, 0, out.width, out.height);

    // Probe pixel read to detect CORS-tainted canvas early.
    ctx.getImageData(0, 0, 1, 1);
    return { canvas: out, tainted: false };
  } catch (error) {
    return {
      canvas: null,
      tainted: true,
      error: error?.name === 'SecurityError'
        ? 'Image pixels are protected by browser cross-origin rules; using spatial and public data sources instead.'
        : (error?.message || 'Unable to read selected image pixels.'),
    };
  }
}

/**
 * Interactive overlay controller attached to a transparent `<canvas>` above the Mapillary viewer.
 * Does NOT modify the underlying street photograph; clears cleanly on cancel or clear.
 */
export class SelectionTool {
  constructor(canvas, { getCameraSnapshot, onSelectionReady, onClear, onCancel } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.getCameraSnapshot = getCameraSnapshot;
    this.onSelectionReady = onSelectionReady;
    this.onClear = onClear;
    this.onCancel = onCancel;

    this.active = false;
    this.mode = SelectionMode.Rectangle;
    this.brushRadius = 22;
    this.drawing = false;
    this.points = [];
    this.rectStart = null;
    this.currentSelection = null;
    this.previewLabel = null;
    this.isSegmented = false;

    this._onResize = () => this.resize();
    this._onPointerDown = (e) => this._handleDown(e);
    this._onPointerMove = (e) => this._handleMove(e);
    this._onPointerUp = (e) => this._handleUp(e);
    this._onDblClick = () => this._finishPolygon();

    window.addEventListener('resize', this._onResize);
    canvas.addEventListener('pointerdown', this._onPointerDown);
    canvas.addEventListener('pointermove', this._onPointerMove);
    canvas.addEventListener('pointerup', this._onPointerUp);
    canvas.addEventListener('dblclick', this._onDblClick);
    this.resize();
  }

  resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.width = w;
    this.height = h;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.render();
  }

  activate(mode = this.mode) {
    this.mode = mode;
    this.active = true;
    this.drawing = false;
    this.points = [];
    this.rectStart = null;
    this.currentSelection = null;
    this.canvas.hidden = false;
    this.canvas.classList.add('active');
    this.render();
  }

  setMode(mode) {
    this.mode = mode;
    this.drawing = false;
    this.points = [];
    this.rectStart = null;
    this.currentSelection = null;
    this.render();
  }

  clearSelection() {
    this.drawing = false;
    this.points = [];
    this.rectStart = null;
    this.currentSelection = null;
    this.previewLabel = null;
    this.isSegmented = false;
    this.render();
    this.onClear?.();
  }

  setPreviewLabel(label, { isSegmented = false } = {}) {
    this.previewLabel = label || null;
    this.isSegmented = Boolean(isSegmented);
    this.render();
  }

  /** Expand the current selected region proportionally without forcing the user to redraw. */
  async expandCurrentSelection(factor = 1.35) {
    if (!this.currentSelection?.screenBbox) return null;
    const bb = this.currentSelection.screenBbox;
    const cx = bb.cx;
    const cy = bb.cy;
    const halfW = Math.min(this.width * 0.48, (bb.width * factor) * 0.5);
    const halfH = Math.min(this.height * 0.48, (bb.height * factor) * 0.5);
    const nextPoly = [
      { x: Math.max(4, cx - halfW), y: Math.max(4, cy - halfH) },
      { x: Math.min(this.width - 4, cx + halfW), y: Math.max(4, cy - halfH) },
      { x: Math.min(this.width - 4, cx + halfW), y: Math.min(this.height - 4, cy + halfH) },
      { x: Math.max(4, cx - halfW), y: Math.min(this.height - 4, cy + halfH) },
    ];
    this.mode = SelectionMode.Rectangle;
    this.points = nextPoly;
    await this._finalizeSelection(0);
    return this.currentSelection;
  }

  /** Re-enter drawing cleanly while keeping the preview label reset so user can adjust boundaries. */
  editSelection() {
    this.currentSelection = null;
    this.previewLabel = null;
    this.isSegmented = false;
    this.render();
  }

  deactivate() {
    this.active = false;
    this.drawing = false;
    this.points = [];
    this.rectStart = null;
    this.currentSelection = null;
    this.previewLabel = null;
    this.isSegmented = false;
    this.canvas.classList.remove('active');
    this.canvas.hidden = true;
    this.render();
  }

  cancel() {
    this.deactivate();
    this.onCancel?.();
  }

  _pointOf(e) {
    const rect = this.canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  _handleDown(e) {
    if (!this.active || e.button > 0) return;
    e.preventDefault();
    e.stopPropagation();
    const pt = this._pointOf(e);

    if (this.mode === SelectionMode.Polygon) {
      // Close polygon if clicking close to the first vertex.
      if (this.points.length >= 3 && Math.hypot(pt.x - this.points[0].x, pt.y - this.points[0].y) < 18) {
        this._finishPolygon();
        return;
      }
      this.currentSelection = null;
      this.points.push(pt);
      this.render();
      return;
    }

    this.canvas.setPointerCapture?.(e.pointerId);
    this.currentSelection = null;
    this.drawing = true;
    if (this.mode === SelectionMode.Rectangle) {
      this.rectStart = pt;
      this.points = [pt, pt];
    } else {
      this.points = [pt];
    }
    this.render();
  }

  _handleMove(e) {
    if (!this.active || !this.drawing) return;
    const pt = this._pointOf(e);
    if (this.mode === SelectionMode.Rectangle && this.rectStart) {
      this.points = rectToPolygon(this.rectStart, pt);
    } else {
      this.points.push(pt);
    }
    this.render();
  }

  _handleUp(e) {
    if (!this.active || !this.drawing || this.mode === SelectionMode.Polygon) return;
    this.drawing = false;
    try { this.canvas.releasePointerCapture?.(e.pointerId); } catch {}
    const pad = this.mode === SelectionMode.Brush ? this.brushRadius : 0;
    this._finalizeSelection(pad);
  }

  _finishPolygon() {
    if (this.mode !== SelectionMode.Polygon || this.points.length < 3) return;
    this._finalizeSelection(0);
  }

  async _finalizeSelection(pad = 0) {
    const clean = this.mode === SelectionMode.Rectangle
      ? this.points
      : simplifyPath(this.points, 3);
    const bbox = computeBoundingBox(clean, pad);
    if (!bbox || bbox.width < 12 || bbox.height < 12) {
      this.points = [];
      this.render();
      return;
    }
    const snapshot = (await this.getCameraSnapshot?.()) ?? { width: this.width, height: this.height };
    snapshot.width = this.width;
    snapshot.height = this.height;
    this.points = clean;
    this.currentSelection = mapSelectionToPanorama(clean, bbox, snapshot, pad);
    this.render();
    this.onSelectionReady?.(this.currentSelection);
  }

  render() {
    const ctx = this.ctx;
    if (!ctx) return;
    ctx.clearRect(0, 0, this.width, this.height);
    if (!this.active || this.points.length === 0) return;

    // Gentle vignette mask around the selected area when finalised.
    if (this.currentSelection && this.points.length >= 3) {
      ctx.save();
      ctx.fillStyle = 'rgba(8, 12, 18, 0.36)';
      ctx.beginPath();
      ctx.rect(0, 0, this.width, this.height);
      if (this.mode !== SelectionMode.Brush) {
        ctx.moveTo(this.points[0].x, this.points[0].y);
        for (let i = 1; i < this.points.length; i += 1) ctx.lineTo(this.points[i].x, this.points[i].y);
        ctx.closePath();
        ctx.fill('evenodd');
      }
      ctx.restore();
    }

    ctx.save();
    if (this.mode === SelectionMode.Brush) {
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.lineWidth = this.brushRadius * 2;
      ctx.strokeStyle = 'rgba(228, 161, 60, 0.30)';
      ctx.beginPath();
      ctx.moveTo(this.points[0].x, this.points[0].y);
      for (let i = 1; i < this.points.length; i += 1) ctx.lineTo(this.points[i].x, this.points[i].y);
      ctx.stroke();

      ctx.lineWidth = 1.5;
      ctx.strokeStyle = 'rgba(246, 200, 114, 0.92)';
      ctx.setLineDash([5, 5]);
      const bb = computeBoundingBox(this.points, this.brushRadius);
      if (bb) ctx.strokeRect(bb.minX, bb.minY, bb.width, bb.height);
    } else {
      ctx.beginPath();
      ctx.moveTo(this.points[0].x, this.points[0].y);
      for (let i = 1; i < this.points.length; i += 1) ctx.lineTo(this.points[i].x, this.points[i].y);
      if (this.mode !== SelectionMode.Polygon || this.currentSelection) ctx.closePath();

      ctx.fillStyle = this.currentSelection ? 'rgba(242, 184, 91, 0.06)' : 'rgba(228, 161, 60, 0.14)';
      if (this.mode !== SelectionMode.Polygon || this.currentSelection) ctx.fill();

      // Subtle outer glow + crisp illuminated border (never obscures inner text).
      ctx.shadowColor = this.isSegmented ? 'rgba(110, 231, 183, 0.78)' : 'rgba(242, 184, 91, 0.78)';
      ctx.shadowBlur = this.currentSelection ? 16 : 10;
      ctx.strokeStyle = this.isSegmented ? '#7ee7b3' : '#f2b85b';
      ctx.lineWidth = 2.2;
      if (!this.isSegmented && this.currentSelection) ctx.setLineDash([7, 4]);
      ctx.stroke();
      ctx.setLineDash([]);

      // Draw soft preview caption slightly ABOVE the border so the selected text stays 100% clear.
      if (this.currentSelection && this.previewLabel) {
        const bb = this.currentSelection.screenBbox;
        if (bb) {
          ctx.shadowBlur = 0;
          ctx.font = '600 12px "DM Sans", system-ui, sans-serif';
          const text = this.isSegmented ? this.previewLabel : `${this.previewLabel} (approx.)`;
          const tw = Math.min(280, ctx.measureText(text).width + 18);
          const lx = Math.max(8, Math.min(this.width - tw - 8, bb.minX));
          const ly = bb.minY > 36 ? bb.minY - 30 : Math.min(this.height - 32, bb.maxY + 8);
          ctx.fillStyle = 'rgba(12, 16, 22, 0.88)';
          ctx.strokeStyle = this.isSegmented ? 'rgba(126, 231, 179, 0.55)' : 'rgba(242, 184, 91, 0.55)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.roundRect ? ctx.roundRect(lx, ly, tw, 24, 6) : ctx.rect(lx, ly, tw, 24);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = '#f3f5f8';
          ctx.fillText(text, lx + 9, ly + 16, tw - 18);
        }
      }

      // Vertex dots for polygon mode.
      if (this.mode === SelectionMode.Polygon && !this.currentSelection) {
        ctx.shadowBlur = 0;
        ctx.fillStyle = '#ffffff';
        for (const p of this.points) {
          ctx.beginPath();
          ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    ctx.restore();
  }

  dispose() {
    window.removeEventListener('resize', this._onResize);
    this.canvas.removeEventListener('pointerdown', this._onPointerDown);
    this.canvas.removeEventListener('pointermove', this._onPointerMove);
    this.canvas.removeEventListener('pointerup', this._onPointerUp);
    this.canvas.removeEventListener('dblclick', this._onDblClick);
  }
}
