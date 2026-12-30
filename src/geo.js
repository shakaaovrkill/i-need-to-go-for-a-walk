// Pure helpers. No browser or library code here, so tests can run in Node.
const METRES_PER_DEGREE = 111320;
const RAD = Math.PI / 180;

export const normDeg = (d) => ((d % 360) + 360) % 360;

/** Smallest difference between two bearings, 0 to 180 degrees. */
export function angleDiff(a, b) {
  const d = Math.abs(normDeg(a) - normDeg(b));
  return d > 180 ? 360 - d : d;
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

/** Nearest image, preferring 360 photos. */
export function pickImage(images, target) {
  const score = (i) => {
    const [lng, lat] = i.computed_geometry.coordinates;
    const x = (lng - target.lng) * Math.cos(target.lat * RAD);
    return Math.hypot(x, lat - target.lat);
  };
  const usable = images.filter((i) => i.computed_geometry);
  const panos = usable.filter((i) => i.is_pano);
  const pool = panos.length ? panos : usable;
  return pool.sort((a, b) => score(a) - score(b))[0] ?? null;
}
