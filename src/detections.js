// Mapillary Graph API v4 semantic object detections (cached per image ID).
// Zero external ML models, zero paid APIs.
// Privacy rule: strictly skips `human--person*` and NEVER extracts licence plates or identifies individuals.
import { detectionOverlapsSelection } from './selection.js';

const detectionCache = new Map();

function readVarint(bytes, offset) {
  let result = 0;
  let shift = 0;
  let pos = offset;
  while (pos < bytes.length) {
    const b = bytes[pos++];
    result |= (b & 0x7f) << shift;
    if ((b & 0x80) === 0) break;
    shift += 7;
    if (shift > 35) break;
  }
  return [result >>> 0, pos];
}

function zigzag(n) {
  return (n >>> 1) ^ -(n & 1);
}

function base64ToBytes(b64) {
  if (typeof globalThis.atob === 'function') {
    const bin = globalThis.atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
    return out;
  }
  return new Uint8Array(Buffer.from(b64, 'base64'));
}

/** Decode a Mapillary MVT detection geometry payload into normalized [0..1] image bounds. */
export function decodeMvtBounds(base64Geom) {
  if (!base64Geom || typeof base64Geom !== 'string') return null;
  let bytes;
  try { bytes = base64ToBytes(base64Geom); } catch { return null; }

  let extent = 4096;
  let geomSlice = null;
  let pos = 0;
  while (pos < bytes.length) {
    const [tag, nextPos] = readVarint(bytes, pos);
    pos = nextPos;
    const field = tag >>> 3;
    const wire = tag & 7;
    if (wire === 0) {
      [, pos] = readVarint(bytes, pos);
    } else if (wire === 2) {
      const [len, start] = readVarint(bytes, pos);
      const end = Math.min(bytes.length, start + len);
      if (field === 3) {
        let lp = start;
        while (lp < end) {
          const [lTag, lNext] = readVarint(bytes, lp);
          lp = lNext;
          const lField = lTag >>> 3;
          const lWire = lTag & 7;
          if (lWire === 0) {
            const [val, np] = readVarint(bytes, lp);
            lp = np;
            if (lField === 5 && val > 0) extent = val;
          } else if (lWire === 2) {
            const [lLen, lStart] = readVarint(bytes, lp);
            const lEnd = Math.min(end, lStart + lLen);
            if (lField === 2) {
              let fp = lStart;
              while (fp < lEnd) {
                const [fTag, fNext] = readVarint(bytes, fp);
                fp = fNext;
                const fField = fTag >>> 3;
                const fWire = fTag & 7;
                if (fWire === 0) [, fp] = readVarint(bytes, fp);
                else if (fWire === 2) {
                  const [fLen, fStart] = readVarint(bytes, fp);
                  const fEnd = Math.min(lEnd, fStart + fLen);
                  if (fField === 4) { geomSlice = bytes.subarray(fStart, fEnd); break; }
                  fp = fEnd;
                } else break;
              }
            }
            lp = lEnd;
          } else break;
        }
      }
      pos = end;
    } else break;
  }

  if (!geomSlice?.length || extent <= 0) return null;
  let gp = 0;
  let cx = 0;
  let cy = 0;
  let xMin = Infinity;
  let xMax = -Infinity;
  let yMin = Infinity;
  let yMax = -Infinity;
  let count = 0;

  while (gp < geomSlice.length) {
    const [cmdInt, np] = readVarint(geomSlice, gp);
    gp = np;
    const cmdId = cmdInt & 7;
    const cmdCount = cmdInt >>> 3;
    if (cmdId === 1 || cmdId === 2) {
      for (let i = 0; i < cmdCount && gp < geomSlice.length; i += 1) {
        const [rx, p1] = readVarint(geomSlice, gp);
        const [ry, p2] = readVarint(geomSlice, p1);
        gp = p2;
        cx += zigzag(rx);
        cy += zigzag(ry);
        if (cx < xMin) xMin = cx;
        if (cx > xMax) xMax = cx;
        if (cy < yMin) yMin = cy;
        if (cy > yMax) yMax = cy;
        count += 1;
      }
    } else if (cmdId !== 7) break;
  }
  if (!count) return null;
  return {
    xMin: Math.max(0, Math.min(1, xMin / extent)),
    xMax: Math.max(0, Math.min(1, xMax / extent)),
    yMin: Math.max(0, Math.min(1, yMin / extent)),
    yMax: Math.max(0, Math.min(1, yMax / extent)),
  };
}

/** Human-friendly detection group label (never exposes private people or licence plates). */
export function classifyDetectionLabel(value = '') {
  const v = String(value).toLowerCase();
  if (v.startsWith('human--')) return null; // Privacy: never research individuals.
  if (v.includes('license-plate') || v.includes('licence-plate')) return null; // Privacy: never extract plates.
  if (v.startsWith('object--vehicle--caravan') || v.includes('trailer')) return { group: 'vehicle', label: 'Trailer / Caravan' };
  if (v.includes('van') || v.includes('minibus')) return { group: 'vehicle', label: 'Van' };
  if (v.includes('pickup')) return { group: 'vehicle', label: 'Pickup truck' };
  if (v.startsWith('object--vehicle--car')) return { group: 'vehicle', label: 'Car' };
  if (v.startsWith('object--vehicle--bus')) return { group: 'vehicle', label: 'Bus' };
  if (v.startsWith('object--vehicle--truck')) return { group: 'vehicle', label: 'Truck' };
  if (v.startsWith('object--vehicle--motorcycle') || v.includes('scooter') || v.includes('motorbike')) return { group: 'vehicle', label: 'Motorcycle' };
  if (v.startsWith('object--vehicle--bicycle')) return { group: 'vehicle', label: 'Bicycle' };
  if (v.startsWith('object--vehicle--on-rails')) return { group: 'vehicle', label: 'Transit / Rail vehicle' };
  if (v.startsWith('object--vehicle--')) return { group: 'vehicle', label: 'Vehicle' };
  if (v.includes('billboard')) return { group: 'billboard', label: 'Billboard' };
  if (v.includes('advertisement') || v.includes('advertising')) return { group: 'billboard', label: 'Advertisement' };
  if (v.includes('banner')) return { group: 'billboard', label: 'Banner' };
  if (v.includes('shop-sign') || v.includes('store-sign') || v.includes('sign--store')) return { group: 'sign', label: 'Shop Sign' };
  if (v.includes('sign--information') || v.includes('information-sign')) return { group: 'sign', label: 'Information Sign' };
  if (v.includes('traffic-sign')) return { group: 'sign', label: 'Traffic Sign' };
  if (v.includes('signage') || v.includes('object--sign--')) return { group: 'sign', label: 'Sign' };
  if (v.startsWith('construction--structure--building')) return { group: 'building', label: 'Building' };
  return null;
}

/** Fetch & cache all public non-personal detections for an image ID. */
export async function fetchDetectionsForImage(token, imageId, { signal } = {}) {
  if (!token || !imageId || String(imageId).startsWith('demo-')) return [];

  if (!detectionCache.has(imageId)) {
    const p = (async () => {
      try {
        const url = new URL(`https://graph.mapillary.com/${encodeURIComponent(imageId)}/detections`);
        url.search = new URLSearchParams({
          access_token: token,
          fields: 'value,geometry',
          limit: '150',
        });
        const res = await fetch(url, { signal });
        if (!res.ok) return [];
        const data = (await res.json())?.data ?? [];
        const parsed = [];
        for (const item of data) {
          const info = classifyDetectionLabel(item?.value);
          if (!info) continue;
          const bounds = decodeMvtBounds(item.geometry);
          if (!bounds) continue;
          parsed.push({
            value: item.value,
            ...info,
            bounds,
            basicBbox: { x1: bounds.xMin, x2: bounds.xMax, y1: bounds.yMin, y2: bounds.yMax },
          });
        }
        return parsed;
      } catch {
        return [];
      }
    })();
    detectionCache.set(imageId, p);
  }

  return detectionCache.get(imageId);
}

/** Fetch & cache public non-personal detections overlapping a selection bbox. */
export async function findDetectionsInSelection(token, imageId, selectionBasicBbox, { signal } = {}) {
  const all = await fetchDetectionsForImage(token, imageId, { signal });
  return all.filter((d) => detectionOverlapsSelection(d.bounds, selectionBasicBbox));
}
