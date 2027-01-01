// Pure geographic, spherical-distance, polygon, and spatial-tile utilities (zero DOM imports).
// Bearing convention: degrees clockwise from North (0 = N, 90 = E, 180 = S, 270 = W).
const EARTH_RADIUS_M = 6371000;
const METRES_PER_DEGREE = 111320;
const RAD = Math.PI / 180;
const DEG = 180 / Math.PI;

export const normDeg = (d) => ((d % 360) + 360) % 360;

/** Smallest unsigned difference between two bearings, 0..180 degrees. */
export function angleDiff(a, b) {
  const d = Math.abs(normDeg(a) - normDeg(b));
  return d > 180 ? 360 - d : d;
}

/** Signed shortest rotation from `fromDeg` to `toDeg`, range (-180, 180]. */
export function shortestAngleDelta(fromDeg, toDeg) {
  const raw = ((normDeg(toDeg) - normDeg(fromDeg) + 540) % 360) - 180;
  return raw === -180 ? 180 : raw;
}

/** Interpolate between two bearings along the shortest arc. */
export function lerpAngle(fromDeg, toDeg, t) {
  return normDeg(fromDeg + shortestAngleDelta(fromDeg, toDeg) * Math.max(0, Math.min(1, t)));
}

/** Rotate bearing smoothly toward target by at most `maxStepDeg`. */
export function rotateToward(fromDeg, toDeg, maxStepDeg) {
  const delta = shortestAngleDelta(fromDeg, toDeg);
  if (Math.abs(delta) <= maxStepDeg) return normDeg(toDeg);
  return normDeg(fromDeg + Math.sign(delta) * maxStepDeg);
}

/** Move a point by metres east and north (accurate for neighbourhood scales). */
export function offsetLngLat({ lng, lat }, east, north) {
  const cosLat = Math.max(0.05, Math.cos(lat * RAD));
  return {
    lng: lng + east / (METRES_PER_DEGREE * cosLat),
    lat: lat + north / METRES_PER_DEGREE,
  };
}

/** Point `distance` metres away along `bearing` (deg clockwise from North). */
export function ahead(from, bearing, distance) {
  const r = bearing * RAD;
  return offsetLngLat(from, Math.sin(r) * distance, Math.cos(r) * distance);
}

/** Convert `{ lng, lat }` to local metres `{ x: east, y: north }` relative to `origin`. */
export function toMetres(origin, { lng, lat }) {
  const cosLat = Math.max(0.05, Math.cos(origin.lat * RAD));
  return {
    x: (lng - origin.lng) * METRES_PER_DEGREE * cosLat,
    y: (lat - origin.lat) * METRES_PER_DEGREE,
  };
}

/** Convert local `{ x: east, y: north }` metres back to `{ lng, lat }` from `origin`. */
export function fromMetres(origin, { x, y }) {
  return offsetLngLat(origin, x, y);
}

/** True great-circle Haversine distance in metres between two `{ lat, lng }` coordinates. */
export function haversineMetres(a, b) {
  const dLat = (b.lat - a.lat) * RAD;
  const dLng = (b.lng - a.lng) * RAD;
  const lat1 = a.lat * RAD;
  const lat2 = b.lat * RAD;
  const sinLat = Math.sin(dLat * 0.5);
  const sinLng = Math.sin(dLng * 0.5);
  const h = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Geographic distance helper (uses accurate Haversine calculation). */
export function distanceMetres(a, b) {
  return haversineMetres(a, b);
}

/** Bearing in degrees (0..360, clockwise from North) from point a to point b (metres). */
export function bearingBetween(a, b) {
  return normDeg(Math.atan2(b.x - a.x, b.y - a.y) * DEG);
}

/** Initial geographic bearing (deg, 0..360) from `{ lat, lng }` a to b. */
export function bearingBetweenLngLat(a, b) {
  return bearingBetween({ x: 0, y: 0 }, toMetres(a, b));
}

/** Compact human-readable distance string (e.g. `42 m`, `500 m`, `1.2 km`). */
export function formatDistance(metres) {
  const m = Math.max(0, Number(metres) || 0);
  if (m >= 1000) {
    const km = m / 1000;
    return Number.isInteger(km) ? `${km} km` : `${km.toFixed(1)} km`;
  }
  return `${Math.round(m)} m`;
}

/** Compass cardinal label for a bearing in degrees. */
export function cardinalLabel(deg) {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return dirs[Math.round(normDeg(deg) / 45) % 8];
}

/** Parse "lat, lng" strings. Returns null if invalid. */
export function parseLatLng(text) {
  const m = String(text ?? '').trim().match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
  if (!m) return null;
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
}

/** Validate a user-entered coordinate string with explicit range errors. */
export function validateCoordinateQuery(text) {
  const m = String(text ?? '').trim().match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
  if (!m) return { looksLikeCoord: false, valid: false, coords: null, error: null };
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
    return { looksLikeCoord: true, valid: false, coords: null, error: 'Latitude must be between -90 and 90.' };
  }
  if (!Number.isFinite(lng) || lng < -180 || lng > 180) {
    return { looksLikeCoord: true, valid: false, coords: null, error: 'Longitude must be between -180 and 180.' };
  }
  return { looksLikeCoord: true, valid: true, coords: { lat, lng }, error: null };
}

/** Convert `{ lat, lng }` + radius (metres) to Mapillary bbox `minLon,minLat,maxLon,maxLat`. */
export function bboxAround({ lat, lng }, radiusMetres) {
  const dLat = radiusMetres / METRES_PER_DEGREE;
  const dLng = radiusMetres / (METRES_PER_DEGREE * Math.max(0.05, Math.cos(lat * RAD)));
  return [lng - dLng, lat - dLat, lng + dLng, lat + dLat].join(',');
}

/**
 * Ray-casting point-in-polygon check.
 * Ring vertices may be `{ lat, lng }` or `{ lat, lon }` (OSM Overpass geometry format).
 */
export function pointInPolygon(point, ring) {
  if (!Array.isArray(ring) || ring.length < 3) return false;
  let inside = false;
  const px = point.lng;
  const py = point.lat;

  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const xi = ring[i].lng ?? ring[i].lon;
    const yi = ring[i].lat;
    const xj = ring[j].lng ?? ring[j].lon;
    const yj = ring[j].lat;
    if (!Number.isFinite(xi) || !Number.isFinite(yi) || !Number.isFinite(xj) || !Number.isFinite(yj)) {
      continue;
    }
    const intersects = ((yi > py) !== (yj > py))
      && (px < ((xj - xi) * (py - yi)) / ((yj - yi) || 1e-12) + xi);
    if (intersects) inside = !inside;
  }
  return inside;
}

/** Compute centroid `{ lat, lng }` of a polygon ring. */
export function polygonCentroid(ring) {
  if (!Array.isArray(ring) || ring.length === 0) return null;
  let sumLat = 0;
  let sumLng = 0;
  let count = 0;
  // Skip duplicate closing vertex if present.
  const first = ring[0];
  const last = ring[ring.length - 1];
  const end = ring.length > 3
    && first.lat === last.lat
    && (first.lng ?? first.lon) === (last.lng ?? last.lon)
    ? ring.length - 1
    : ring.length;

  for (let i = 0; i < end; i += 1) {
    const lat = ring[i].lat;
    const lng = ring[i].lng ?? ring[i].lon;
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    sumLat += lat;
    sumLng += lng;
    count += 1;
  }
  return count > 0 ? { lat: sumLat / count, lng: sumLng / count } : null;
}

/** Approximate footprint area in square metres (used to pick the tightest enclosing building). */
export function approxPolygonAreaM2(ring) {
  const c = polygonCentroid(ring);
  if (!c || ring.length < 3) return Infinity;
  let area = 0;
  for (let i = 0; i < ring.length; i += 1) {
    const p1 = toMetres(c, { lat: ring[i].lat, lng: ring[i].lng ?? ring[i].lon });
    const next = ring[(i + 1) % ring.length];
    const p2 = toMetres(c, { lat: next.lat, lng: next.lng ?? next.lon });
    area += p1.x * p2.y - p2.x * p1.y;
  }
  return Math.abs(area) * 0.5;
}

/** Compute discrete spatial grid tile coordinates `{ tx, ty }` and key. */
export function spatialTileCoords(coords, tileSizeDeg = 0.0015) {
  const ty = Math.floor(coords.lat / tileSizeDeg);
  const tx = Math.floor(coords.lng / tileSizeDeg);
  return { tx, ty, key: `${tx}:${ty}` };
}

/** Return geographic bounding box `{ south, west, north, east, center }` for a tile. */
export function tileBounds(tx, ty, tileSizeDeg = 0.0015) {
  const south = ty * tileSizeDeg;
  const north = south + tileSizeDeg;
  const west = tx * tileSizeDeg;
  const east = west + tileSizeDeg;
  return {
    tx,
    ty,
    key: `${tx}:${ty}`,
    south,
    west,
    north,
    east,
    center: { lat: (south + north) * 0.5, lng: (west + east) * 0.5 },
  };
}

/** Closest point on a tile box to `coords` (used for exact circular radius intersection). */
function tileMinDistanceMetres(coords, bounds) {
  const clampedLat = Math.max(bounds.south, Math.min(bounds.north, coords.lat));
  const clampedLng = Math.max(bounds.west, Math.min(bounds.east, coords.lng));
  return haversineMetres(coords, { lat: clampedLat, lng: clampedLng });
}

/**
 * Return spatial tiles overlapping a circle of `radiusMetres` around `cameraCoords`,
 * optionally intersected with an overall exploration zone so we NEVER query outside it.
 * Sorted nearest-first so immediate surroundings always load before preloaded outer tiles.
 */
export function tilesIntersectingRadius(cameraCoords, radiusMetres, {
  tileSizeDeg = 0.0015,
  zoneOrigin = null,
  zoneRadiusMetres = Infinity,
} = {}) {
  const dLat = radiusMetres / METRES_PER_DEGREE;
  const dLng = radiusMetres / (METRES_PER_DEGREE * Math.max(0.05, Math.cos(cameraCoords.lat * RAD)));
  const minTy = Math.floor((cameraCoords.lat - dLat) / tileSizeDeg);
  const maxTy = Math.floor((cameraCoords.lat + dLat) / tileSizeDeg);
  const minTx = Math.floor((cameraCoords.lng - dLng) / tileSizeDeg);
  const maxTx = Math.floor((cameraCoords.lng + dLng) / tileSizeDeg);

  const tiles = [];
  for (let ty = minTy; ty <= maxTy; ty += 1) {
    for (let tx = minTx; tx <= maxTx; tx += 1) {
      const b = tileBounds(tx, ty, tileSizeDeg);
      const distCam = tileMinDistanceMetres(cameraCoords, b);
      if (distCam > radiusMetres) continue;
      if (zoneOrigin && Number.isFinite(zoneRadiusMetres)) {
        const distZone = tileMinDistanceMetres(zoneOrigin, b);
        if (distZone > zoneRadiusMetres) continue;
      }
      tiles.push({ ...b, distFromCamera: distCam });
    }
  }
  return tiles.sort((a, b) => a.distFromCamera - b.distFromCamera);
}

/**
 * Rank Mapillary images for panoramic viewpoint exploration:
 *  1. Strongly prefer 360-degree panoramas (`is_pano`).
 *  2. Favour images belonging to richer, connected `sequence` runs.
 *  3. Prefer closer images to `target`.
 */
export function rankImages(images, target) {
  const usable = (images ?? []).filter(
    (img) => Array.isArray(img?.computed_geometry?.coordinates)
      && img.computed_geometry.coordinates.length >= 2,
  );
  if (!usable.length) return [];

  const sequenceCounts = new Map();
  for (const img of usable) {
    if (img.sequence) {
      sequenceCounts.set(img.sequence, (sequenceCounts.get(img.sequence) ?? 0) + 1);
    }
  }

  return usable
    .map((img) => {
      const [lng, lat] = img.computed_geometry.coordinates;
      const dist = haversineMetres(target, { lat, lng });
      const seqCount = img.sequence ? (sequenceCounts.get(img.sequence) ?? 1) : 1;
      const hasPano = Boolean(img.is_pano);
      const seqBonus = Math.min(seqCount - 1, 25) * 3.0;
      const score = dist - seqBonus + (hasPano ? 0 : 10000);
      return { img, dist, seqCount, score };
    })
    .sort((a, b) => a.score - b.score)
    .map((entry) => entry.img);
}

/** Best nearby image, preferring connected 360-degree panoramas. */
export function pickImage(images, target) {
  return rankImages(images, target)[0] ?? null;
}

/** Frame-rate independent exponential damping. */
export function damp(current, target, lambda, dt) {
  return current + (target - current) * (1 - Math.exp(-lambda * Math.max(0, dt)));
}
