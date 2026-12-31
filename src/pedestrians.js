// Real pedestrian awareness using Mapillary Graph API v4 semantic detections
// (`human--person--individual`, `human--rider--*`).
//
// Zero external CV/ML models, zero paid APIs, zero image uploads.
// Decodes Mapillary's base64-encoded Mapbox Vector Tile (MVT) polygon payloads directly
// in pure JavaScript (~50 lines).
//
// HONEST LIMITATION:
// These detections live in the 2D image plane. Estimated distances come from apparent
// vertical angular height assuming a ~1.7 m tall standing adult (monocular approximation).
// This is NOT exact 3D collision detection — it drives subtle, respectful sidestepping,
// gentle slowing, or a brief nod when someone appears close ahead.
import { CONFIG } from './config.js';
import { shortestAngleDelta } from './geo.js';

const detectionCache = new Map(); // imageId -> Promise<PedestrianEstimate[]>

// Minimal protobuf varint reader.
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

/** Decode base64 (works in both Node and browser). */
function base64ToBytes(b64) {
  if (typeof globalThis.atob === 'function') {
    const bin = globalThis.atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
    return out;
  }
  return new Uint8Array(Buffer.from(b64, 'base64'));
}

/**
 * Decode a Mapillary MVT detection geometry string into normalized bounding box
 * `{ xMin, xMax, yMin, yMax, cx, cy, width, height }` in [0..1] image coordinates.
 */
export function decodeMvtBounds(base64Geom) {
  if (!base64Geom || typeof base64Geom !== 'string') return null;
  let bytes;
  try {
    bytes = base64ToBytes(base64Geom);
  } catch {
    return null;
  }

  let extent = 4096;
  let geomSlice = null;

  // Walk outer Message -> Layer (field 3) -> extent (field 5), Feature (field 2) -> geometry (field 4)
  let pos = 0;
  while (pos < bytes.length) {
    const [tag, nextPos] = readVarint(bytes, pos);
    pos = nextPos;
    const field = tag >>> 3;
    const wire = tag & 7;
    if (wire === 0) {
      const [, np] = readVarint(bytes, pos);
      pos = np;
    } else if (wire === 2) {
      const [len, start] = readVarint(bytes, pos);
      const end = Math.min(bytes.length, start + len);
      if (field === 3) {
        // Inside MVT Layer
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
              // Inside MVT Feature
              let fp = lStart;
              while (fp < lEnd) {
                const [fTag, fNext] = readVarint(bytes, fp);
                fp = fNext;
                const fField = fTag >>> 3;
                const fWire = fTag & 7;
                if (fWire === 0) {
                  const [, np] = readVarint(bytes, fp);
                  fp = np;
                } else if (fWire === 2) {
                  const [fLen, fStart] = readVarint(bytes, fp);
                  const fEnd = Math.min(lEnd, fStart + fLen);
                  if (fField === 4) {
                    geomSlice = bytes.subarray(fStart, fEnd);
                    break;
                  }
                  fp = fEnd;
                } else {
                  break;
                }
              }
            }
            lp = lEnd;
          } else {
            break;
          }
        }
      }
      pos = end;
    } else {
      break;
    }
  }

  if (!geomSlice || !geomSlice.length) return null;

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
        const [rawX, p1] = readVarint(geomSlice, gp);
        const [rawY, p2] = readVarint(geomSlice, p1);
        gp = p2;
        cx += zigzag(rawX);
        cy += zigzag(rawY);
        if (cx < xMin) xMin = cx;
        if (cx > xMax) xMax = cx;
        if (cy < yMin) yMin = cy;
        if (cy > yMax) yMax = cy;
        count += 1;
      }
    } else if (cmdId === 7) {
      // ClosePath has no parameters.
    } else {
      break;
    }
  }

  if (!count || extent <= 0) return null;
  const nxMin = Math.max(0, Math.min(1, xMin / extent));
  const nxMax = Math.max(0, Math.min(1, xMax / extent));
  const nyMin = Math.max(0, Math.min(1, yMin / extent));
  const nyMax = Math.max(0, Math.min(1, yMax / extent));
  return {
    xMin: nxMin,
    xMax: nxMax,
    yMin: nyMin,
    yMax: nyMax,
    cx: (nxMin + nxMax) * 0.5,
    cy: (nyMin + nyMax) * 0.5,
    width: Math.max(0, nxMax - nxMin),
    height: Math.max(0, nyMax - nyMin),
  };
}

/**
 * Convert normalized person bounds to approximate world bearing & monocular distance.
 * Assumes ~1.7 m standing adult height; rough estimate only.
 */
export function estimatePedestrianFromBounds(bounds, { compassAngle = 0, isPano = true } = {}) {
  if (!bounds || bounds.height < 0.045 || bounds.height > 0.85) return null;
  // Equirectangular pano spans 360° horizontally and 180° vertically; flat photo ~68° horizontal.
  const hFovDeg = isPano ? 360 : 68;
  const vFovRad = isPano ? Math.PI : (50 * Math.PI) / 180;
  const relBearing = (bounds.cx - 0.5) * hFovDeg;
  const worldBearing = ((compassAngle + relBearing) % 360 + 360) % 360;
  const angularHeight = Math.max(0.06, bounds.height * vFovRad);
  const estDistance = Math.min(25, Math.max(1.2, 1.7 / (2 * Math.tan(angularHeight * 0.5))));
  return {
    worldBearing,
    estDistance,
    bounds,
    isEstimate: true,
  };
}

/**
 * Fetch and cache real pedestrian detections for a Mapillary image ID.
 * Returns `[]` cleanly for demo images, network errors, or when disabled.
 */
export async function fetchPedestriansForImage(token, imageId, { compassAngle = 0, isPano = true } = {}) {
  if (!CONFIG.pedestrians.enabled || !token || !imageId || String(imageId).startsWith('demo-')) {
    return [];
  }
  if (detectionCache.has(imageId)) return detectionCache.get(imageId);

  const promise = (async () => {
    try {
      const url = new URL(`https://graph.mapillary.com/${encodeURIComponent(imageId)}/detections`);
      url.search = new URLSearchParams({
        access_token: token,
        fields: 'value,geometry',
        limit: '120',
      });
      const res = await fetch(url);
      if (!res.ok) return [];
      const data = (await res.json())?.data ?? [];
      const people = [];
      for (const item of data) {
        const val = item?.value ?? '';
        if (!val.startsWith('human--person') && !val.startsWith('human--rider')) continue;
        const bounds = decodeMvtBounds(item.geometry);
        const est = estimatePedestrianFromBounds(bounds, { compassAngle, isPano });
        if (est && est.estDistance <= CONFIG.pedestrians.maxDistMetres + 3) {
          people.push(est);
        }
      }
      return people;
    } catch {
      return [];
    }
  })();

  detectionCache.set(imageId, promise);
  return promise;
}

/**
 * Pure pedestrian-avoidance evaluator (hysteresis-friendly, prevents oscillation).
 * `previousSide`: -1 (left), 0 (none), +1 (right) kept sticky while the same threat persists.
 * Returns `{ situation: 'none'|'sidestep'|'slow_pass'|'brief_interaction', lateralOffset, speedFactor, gazeDeltaDeg, side }`.
 */
export function evaluatePedestrianAvoidance(pedestrians, walkingHeading, previousSide = 0) {
  const { maxDistMetres, closeDistMetres, veryCloseDistMetres, corridorHalfWidth } = CONFIG.pedestrians;
  let closest = null;
  let closestLateral = 0;
  let closestForward = Infinity;

  for (const p of pedestrians ?? []) {
    const rel = shortestAngleDelta(walkingHeading, p.worldBearing);
    if (Math.abs(rel) > 62) continue; // behind or far off to the side
    const rad = (rel * Math.PI) / 180;
    const forward = p.estDistance * Math.cos(rad);
    const lateral = p.estDistance * Math.sin(rad); // + = right of path, - = left
    if (forward <= 0.4 || forward > maxDistMetres) continue;
    if (Math.abs(lateral) > corridorHalfWidth) continue;

    if (forward < closestForward) {
      closestForward = forward;
      closestLateral = lateral;
      closest = p;
    }
  }

  if (!closest) {
    return {
      situation: 'none',
      lateralOffset: 0,
      speedFactor: 1.0,
      gazeDeltaDeg: 0,
      side: 0,
      distance: Infinity,
    };
  }

  // Choose passing side opposite the pedestrian; keep previous side sticky to prevent jitter.
  let passSide = previousSide;
  if (passSide === 0) {
    passSide = closestLateral >= 0 ? -1 : 1; // person on right -> drift slightly left
  }

  if (closestForward <= veryCloseDistMetres && Math.abs(closestLateral) < 0.72) {
    return {
      situation: 'brief_interaction',
      lateralOffset: passSide * 0.65,
      speedFactor: 0.0,
      gazeDeltaDeg: closestLateral >= 0 ? 18 : -18,
      side: passSide,
      distance: closestForward,
    };
  }

  if (closestForward <= closeDistMetres) {
    return {
      situation: 'slow_pass',
      lateralOffset: passSide * 0.92,
      speedFactor: 0.62,
      gazeDeltaDeg: closestLateral >= 0 ? 10 : -10,
      side: passSide,
      distance: closestForward,
    };
  }

  return {
    situation: 'sidestep',
    lateralOffset: passSide * 0.68,
    speedFactor: 0.92,
    gazeDeltaDeg: 0,
    side: passSide,
    distance: closestForward,
  };
}
