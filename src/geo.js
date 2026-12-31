// Pure geographic & coordinate-transform utilities (no browser/library imports).
// World coordinate convention (matches MapillaryJS topocentric ENU):
//   +x = East (metres)
//   +y = North (metres)
//   +z = Up (metres)
//   bearing = degrees clockwise from North (0 = N, 90 = E, 180 = S, 270 = W)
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

/**
 * Convert geographic bearing (deg clockwise from North, character faces +Y)
 * into Three.js right-handed rotation around +Z (radians).
 */
export function bearingToYawRad(bearingDeg) {
  return -normDeg(bearingDeg) * RAD;
}

/** Move a point by metres east and north (accurate for city-block scales). */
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

/** Convert `{ lng, lat }` to metres `{ x: east, y: north }` relative to `origin`. */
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

/** Combine origin-to-reference ENU offset with a local entity offset (no double transform). */
export function localToReferenceEnu(originEnu, localPos, groundOffset = 0) {
  return [
    originEnu[0] + localPos.x,
    originEnu[1] + localPos.y,
    originEnu[2] + (localPos.z ?? 0) + groundOffset,
  ];
}

/** Approximate distance in metres between two `{ lat, lng }` points. */
export function distanceMetres(a, b) {
  const d = toMetres(a, b);
  return Math.hypot(d.x, d.y);
}

/** Bearing in degrees (0..360, clockwise from North) from point a to point b (metres). */
export function bearingBetween(a, b) {
  return normDeg(Math.atan2(b.x - a.x, b.y - a.y) * DEG);
}

/** Geographic bearing (deg) between two `{ lat, lng }` coordinates. */
export function bearingBetweenLngLat(a, b) {
  return bearingBetween({ x: 0, y: 0 }, toMetres(a, b));
}

/** Unit forward & right vectors for a compass bearing (degrees clockwise from North). */
export function axes(bearing) {
  const r = bearing * RAD;
  return {
    fx: Math.sin(r), fy: Math.cos(r),
    rx: Math.cos(r), ry: -Math.sin(r),
  };
}

/** Classify relative direction from `refBearing` to `edgeBearing` as left/straight/right/back. */
export function classifyRelativeTurn(refBearing, edgeBearing) {
  const delta = shortestAngleDelta(refBearing, edgeBearing);
  if (Math.abs(delta) <= 42) return 'straight';
  if (delta < -42 && delta >= -138) return 'left';
  if (delta > 42 && delta <= 138) return 'right';
  return 'back';
}

/** Walking forward or back: pick the next or previous image along a sequence. */
export function walkDirection(viewBearing, photoHeading, wantForward) {
  const facingTravel = angleDiff(viewBearing, photoHeading) <= 90;
  return facingTravel === wantForward ? 'next' : 'prev';
}

/** Read "lat, lng". Returns null if invalid. */
export function parseLatLng(text) {
  const m = text.trim().match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
  if (!m) return null;
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
}

/** Convert `{ lat, lng }` + radius (metres) to Mapillary bbox `minLon,minLat,maxLon,maxLat`. */
export function bboxAround({ lat, lng }, radiusMetres) {
  const dLat = radiusMetres / METRES_PER_DEGREE;
  const dLng = radiusMetres / (METRES_PER_DEGREE * Math.max(0.05, Math.cos(lat * RAD)));
  return [lng - dLng, lat - dLat, lng + dLng, lat + dLat].join(',');
}

/**
 * Rank Mapillary images for comfortable street walking:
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
      const dist = distanceMetres(target, { lat, lng });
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
