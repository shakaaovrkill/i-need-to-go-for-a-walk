// Pure helpers. No browser or library code here, so tests can run in Node.
const METRES_PER_DEGREE = 111320;
const RAD = Math.PI / 180;

export const normDeg = (d) => ((d % 360) + 360) % 360;

/** Smallest difference between two bearings, 0 to 180 degrees. */
export function angleDiff(a, b) {
  const d = Math.abs(normDeg(a) - normDeg(b));
  return d > 180 ? 360 - d : d;
}

/** Signed shortest rotation from `fromDeg` to `toDeg` in range [-180, 180]. */
export function shortestAngleDelta(fromDeg, toDeg) {
  return ((normDeg(toDeg) - normDeg(fromDeg) + 540) % 360) - 180;
}

/** Interpolate smoothly between two bearings along the shortest arc. */
export function lerpAngle(fromDeg, toDeg, t) {
  return normDeg(fromDeg + shortestAngleDelta(fromDeg, toDeg) * Math.max(0, Math.min(1, t)));
}

/** Move a point by metres east and north. Good enough for short distances. */
export function offsetLngLat({ lng, lat }, east, north) {
  return {
    lng: lng + east / (METRES_PER_DEGREE * Math.cos(lat * RAD)),
    lat: lat + north / METRES_PER_DEGREE,
  };
}

/** Point `distance` metres away. Bearing: degrees clockwise from north. */
export function ahead(from, bearing, distance) {
  const r = bearing * RAD;
  return offsetLngLat(from, Math.sin(r) * distance, Math.cos(r) * distance);
}

/** Position in metres (x east, y north) relative to an origin. */
export function toMetres(origin, { lng, lat }) {
  return {
    x: (lng - origin.lng) * METRES_PER_DEGREE * Math.cos(origin.lat * RAD),
    y: (lat - origin.lat) * METRES_PER_DEGREE,
  };
}

/** Approximate distance in metres between two { lat, lng } coordinates. */
export function distanceMetres(a, b) {
  const d = toMetres(a, b);
  return Math.hypot(d.x, d.y);
}

/** Bearing in degrees from point a to point b (both in metres). */
export function bearingBetween(a, b) {
  return normDeg(Math.atan2(b.x - a.x, b.y - a.y) / RAD);
}

/** Unit vector for a bearing: forward, and to the right of it. */
export function axes(bearing) {
  const r = bearing * RAD;
  return {
    fx: Math.sin(r), fy: Math.cos(r),
    rx: Math.cos(r), ry: -Math.sin(r),
  };
}

/** Walking forward or back: should we go to the next or previous photo? */
export function walkDirection(viewBearing, photoHeading, wantForward) {
  const facingTravel = angleDiff(viewBearing, photoHeading) <= 90;
  return facingTravel === wantForward ? 'next' : 'prev';
}

/** Read "lat, lng". Returns null if the text is not a valid coordinate. */
export function parseLatLng(text) {
  const m = text.trim().match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
  if (!m) return null;
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
}

/** Convert a { lat, lng } point and radius in metres to a Mapillary bbox string. */
export function bboxAround({ lat, lng }, radiusMetres) {
  const dLat = radiusMetres / METRES_PER_DEGREE;
  const dLng = radiusMetres / (METRES_PER_DEGREE * Math.max(0.05, Math.cos(lat * RAD)));
  return [lng - dLng, lat - dLat, lng + dLng, lat + dLat].join(',');
}

/**
 * Rank Mapillary images for walking:
 *  1. Strongly prefer 360-degree panoramas (`is_pano`).
 *  2. Prefer images belonging to richer, connected `sequence` runs (reduces dead-ends).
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
      // Lower score is better. Panos get a huge bonus; longer sequences get a meaningful tie-break.
      const seqBonus = Math.min(seqCount - 1, 25) * 2.5;
      const score = dist - seqBonus + (hasPano ? 0 : 10000);
      return { img, dist, seqCount, score };
    })
    .sort((a, b) => a.score - b.score)
    .map((entry) => entry.img);
}

/** Best nearby image, preferring 360 photos and well-connected sequences. */
export function pickImage(images, target) {
  return rankImages(images, target)[0] ?? null;
}

/** Linearly damp a value toward a target in a frame-rate-independent way. */
export function damp(current, target, lambda, dt) {
  return current + (target - current) * (1 - Math.exp(-lambda * Math.max(0, dt)));
}
