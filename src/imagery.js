// The only module that calls the Mapillary Graph API v4.
// Upgraded with:
//   - Best-viewpoint scoring (facing direction, comfortable distance, pano, quality, resolution)
//   - High-resolution image metadata lookup (thumb_2048_url / thumb_original_url for multi-scale OCR)
//   - Zone-bounded viewpoint fetching with accurate computed_compass_angle
import { CONFIG } from './config.js';
import { bboxAround, bearingBetweenLngLat, haversineMetres, shortestAngleDelta } from './geo.js';

const imageDetailCache = new Map();

export class ImageryError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ImageryError';
    this.code = code;
  }
}

export function classifyMapillaryError(error) {
  if (error instanceof ImageryError) return error;
  const msg = error?.message ?? String(error);
  if (/invalid oauth access token|cannot parse access token|\b190\b|\b401\b/i.test(msg)) {
    return new ImageryError(
      'INVALID_TOKEN',
      'The Mapillary client token could not be verified. Check src/config.js or try the offline demo.',
    );
  }
  if (/request timeout|timed out|etimedout/i.test(msg)) {
    return new ImageryError(
      'NETWORK_TIMEOUT',
      'Mapillary street imagery timed out over the current connection. Please try again or use the offline demo.',
    );
  }
  if (/failed to fetch|networkerror|load failed/i.test(msg)) {
    return new ImageryError(
      'NETWORK_ERROR',
      'Could not reach Mapillary right now. Check your internet connection or try the offline demo.',
    );
  }
  return new ImageryError('UNKNOWN', msg);
}

/**
 * Score a candidate Mapillary image for viewing `targetCoords` (e.g., Serena Hotel or Bank of Uganda).
 * Avoids picking a wall-hugging 3 m photo facing away from the building:
 *   - Rewards 360° panoramas (user can look in any direction)
 *   - Rewards comfortable standoff distance (14–65 m beats 3 m right against a fence/wall)
 *   - Rewards camera facing alignment using `computed_compass_angle ?? compass_angle`
 *   - Rewards Mapillary `quality_score` and native resolution
 *   - Rewards connected sequences
 */
export function scoreViewpointForTarget(img, targetCoords, seqCounts = null) {
  const rawCoords = img?.computed_geometry?.coordinates ?? img?.geometry?.coordinates;
  if (!Array.isArray(rawCoords) || rawCoords.length < 2) {
    return { score: -Infinity, distanceMetres: Infinity, facingDeltaDeg: 180, isGoodView: false, reason: 'No coordinates' };
  }
  const vp = { lat: rawCoords[1], lng: rawCoords[0] };
  const distance = haversineMetres(vp, targetCoords);
  const isPano = Boolean(img.is_pano);
  const compass = Number.isFinite(img.computed_compass_angle)
    ? img.computed_compass_angle
    : (Number.isFinite(img.compass_angle) ? img.compass_angle : null);

  const bearingToTarget = bearingBetweenLngLat(vp, targetCoords);
  const facingDelta = compass === null ? 90 : Math.abs(shortestAngleDelta(compass, bearingToTarget));

  const { idealMinDistanceM, idealMaxDistanceM, maxPreferredDistanceM } = CONFIG.viewpoint;

  // 1. Distance sweet spot (standing across the street shows the facade better than hugging a wall).
  let distScore;
  if (distance >= idealMinDistanceM && distance <= idealMaxDistanceM) {
    distScore = 36 - Math.abs(distance - 32) * 0.18;
  } else if (distance < idealMinDistanceM) {
    distScore = 18 + (distance / idealMinDistanceM) * 10; // too close risks showing only a wall/gate
  } else if (distance <= maxPreferredDistanceM) {
    distScore = 30 - ((distance - idealMaxDistanceM) / (maxPreferredDistanceM - idealMaxDistanceM)) * 18;
  } else {
    distScore = Math.max(-25, 12 - (distance - maxPreferredDistanceM) * 0.12);
  }

  // 2. Facing alignment (critical for flat images; modest bonus for panos whose default look aims ahead).
  let facingScore;
  if (isPano) {
    facingScore = 14 - Math.min(180, facingDelta) * 0.04;
  } else {
    facingScore = facingDelta <= 38 ? 28
      : facingDelta <= 65 ? 16
        : facingDelta <= 95 ? 2
          : -18;
  }

  // 3. Pano, quality, resolution & sequence connectivity bonuses.
  const panoScore = isPano ? 34 : 0;
  const qualityScore = Number.isFinite(img.quality_score) ? Math.min(14, img.quality_score * 14) : 4;
  const pixels = (img.width ?? 0) * (img.height ?? 0);
  const resScore = pixels >= 8_000_000 ? 10 : pixels >= 2_000_000 ? 6 : 2;
  const seqBonus = (seqCounts && img.sequence) ? Math.min(10, (seqCounts.get(img.sequence) ?? 0) * 1.2) : 0;

  const total = distScore + facingScore + panoScore + qualityScore + resScore + seqBonus;
  const isGoodView = distance <= maxPreferredDistanceM && (isPano || facingDelta <= 68);
  const reason = isPano
    ? (distance < idealMinDistanceM
      ? `360° viewpoint close to target (${Math.round(distance)} m)`
      : `360° viewpoint facing target (${Math.round(distance)} m away)`)
    : (facingDelta <= 55
      ? `Camera faces target (${Math.round(distance)} m away)`
      : `Nearest available street angle (${Math.round(distance)} m away; target may be off-centre)`);

  return {
    score: Math.round(total * 100) / 100,
    distanceMetres: Math.round(distance),
    facingDeltaDeg: Math.round(facingDelta),
    isPano,
    compassAngle: compass ?? 0,
    isGoodView,
    reason,
    lat: vp.lat,
    lng: vp.lng,
  };
}

/** Rank candidate images for the best visual view of `targetCoords`. */
export function rankViewpointsForTarget(images, targetCoords) {
  const seqCounts = new Map();
  for (const img of images ?? []) {
    if (img?.sequence) seqCounts.set(img.sequence, (seqCounts.get(img.sequence) ?? 0) + 1);
  }
  return (images ?? [])
    .map((img) => ({ img, eval: scoreViewpointForTarget(img, targetCoords, seqCounts) }))
    .filter((x) => Number.isFinite(x.eval.score))
    .sort((a, b) => b.eval.score - a.eval.score);
}

/**
 * Determine whether the user is already positioned to view `targetCoords`:
 *   - 'at-view': sufficiently close (<= 95 m) AND already facing the target (<= 58°)
 *   - 'rotate-only': sufficiently close (<= 95 m) in a panorama or usable angle, but facing away
 *   - 'navigate': too far or poor angle — offer "View this location"
 */
export function evaluateViewpointArrival(currentCoords, currentBearing, targetCoords, {
  isPano = true,
  maxAtViewDistanceM = 95,
  maxFacingDeltaDeg = 58,
} = {}) {
  if (!currentCoords || !targetCoords) {
    return { state: 'navigate', distanceMetres: Infinity, facingDeltaDeg: 180, reason: 'Location unavailable' };
  }
  const distanceMetres = Math.round(haversineMetres(currentCoords, targetCoords));
  const recommendedBearing = bearingBetweenLngLat(currentCoords, targetCoords);
  const facingDeltaDeg = Math.round(Math.abs(shortestAngleDelta(currentBearing ?? 0, recommendedBearing)));

  if (distanceMetres <= maxAtViewDistanceM) {
    if (facingDeltaDeg <= maxFacingDeltaDeg) {
      return {
        state: 'at-view',
        distanceMetres,
        facingDeltaDeg,
        recommendedBearing,
        reason: `You are viewing this location (${distanceMetres} m away).`,
      };
    }
    if (isPano) {
      return {
        state: 'rotate-only',
        distanceMetres,
        facingDeltaDeg,
        recommendedBearing,
        reason: `Close by (${distanceMetres} m), facing another direction.`,
      };
    }
  }

  return {
    state: 'navigate',
    distanceMetres,
    facingDeltaDeg,
    recommendedBearing,
    reason: distanceMetres > maxAtViewDistanceM
      ? `${distanceMetres} m away from your current viewpoint.`
      : 'Move to a viewpoint facing this building.',
  };
}

async function queryImages(token, coords, radiusMetres, limit = CONFIG.searchResultLimit) {
  const url = new URL('https://graph.mapillary.com/images');
  url.search = new URLSearchParams({
    access_token: token,
    fields: 'id,is_pano,sequence,compass_angle,computed_compass_angle,computed_geometry,width,height,quality_score,thumb_2048_url',
    bbox: bboxAround(coords, radiusMetres),
    limit: String(limit),
  });

  let res;
  try {
    res = await fetch(url);
  } catch (error) {
    throw classifyMapillaryError(error);
  }

  if (!res.ok) {
    if (res.status === 400 || res.status === 401 || res.status === 403) {
      throw new ImageryError(
        'INVALID_TOKEN',
        `Mapillary rejected the request (${res.status}). Check that the public client token in src/config.js is valid.`,
      );
    }
    throw new ImageryError(
      'API_ERROR',
      `Mapillary returned status ${res.status}. Please try again or enter the offline demo.`,
    );
  }

  const body = await res.json();
  return Array.isArray(body?.data) ? body.data : [];
}

/**
 * Fetch highest legitimately available source image URLs for multi-scale OCR & contextual scanning.
 * Verified CORS `*` on both `thumb_2048_url` and `thumb_original_url`.
 */
export async function fetchImageDetails(token, imageId, { signal } = {}) {
  const cleanToken = (token ?? '').trim();
  if (!cleanToken || !imageId || String(imageId).startsWith('demo-')) return null;
  if (imageDetailCache.has(imageId)) return imageDetailCache.get(imageId);

  const p = (async () => {
    try {
      const url = new URL(`https://graph.mapillary.com/${encodeURIComponent(imageId)}`);
      url.search = new URLSearchParams({
        access_token: cleanToken,
        fields: 'id,is_pano,width,height,quality_score,compass_angle,computed_compass_angle,thumb_2048_url,thumb_original_url',
      });
      const res = await fetch(url, { signal });
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    }
  })();
  imageDetailCache.set(imageId, p);
  return p;
}

/**
 * Search outward across expanding radii to find the BEST VIEW of `coords`
 * (not merely the closest photograph!).
 */
export async function findBestStartImage(token, coords, { onProgress, maxRadius } = {}) {
  const cleanToken = (token ?? '').trim();
  if (!cleanToken) {
    throw new ImageryError(
      'NO_TOKEN',
      'No Mapillary client token is configured yet. Add your public token in src/config.js or enter the offline demo.',
    );
  }

  const radii = maxRadius
    ? CONFIG.searchRadiiMetres.filter((r) => r <= Math.max(maxRadius, CONFIG.searchRadiiMetres[0]))
    : CONFIG.searchRadiiMetres;
  let bestOverall = null;

  for (const radius of radii) {
    onProgress?.(`Comparing viewpoints within ${radius} m…`);
    const candidates = await queryImages(cleanToken, coords, radius);
    if (!candidates.length) continue;

    const ranked = rankViewpointsForTarget(candidates, coords);
    const top = ranked[0];
    if (!top) continue;

    const match = {
      id: top.img.id,
      isPano: top.eval.isPano,
      sequence: top.img.sequence ?? null,
      compassAngle: top.eval.compassAngle,
      width: top.img.width ?? null,
      height: top.img.height ?? null,
      qualityScore: top.img.quality_score ?? null,
      highResUrl: top.img.thumb_2048_url ?? null,
      lat: top.eval.lat,
      lng: top.eval.lng,
      distanceMetres: top.eval.distanceMetres,
      facingDeltaDeg: top.eval.facingDeltaDeg,
      viewScore: top.eval.score,
      isGoodView: top.eval.isGoodView,
      viewReason: top.eval.reason,
      radiusSearched: radius,
      fallbackIds: ranked.slice(1, 3).map((r) => r.img.id),
    };

    if (!bestOverall || match.viewScore > bestOverall.viewScore) {
      bestOverall = match;
    }
    // If we found a strong 360° viewpoint or well-aligned flat view in ideal range, use it right away!
    if (match.isGoodView && match.isPano && match.distanceMetres <= 80) return match;
    if (match.isGoodView && radius >= 140) return match;
  }

  if (bestOverall) return bestOverall;

  throw new ImageryError(
    'NO_COVERAGE',
    `No Mapillary street viewpoints were found within ${radii[radii.length - 1]} m of this destination. Try another place or explore the offline demo.`,
  );
}

/**
 * Fetch real panoramic viewpoints strictly inside an ExplorationZone for the radar switcher
 * and best-view navigation to Nearby Places.
 */
export async function fetchZoneViewpoints(token, zone, { limit = CONFIG.nearbyViewpointLimit } = {}) {
  const cleanToken = (token ?? '').trim();
  if (!cleanToken || !zone || zone.origin.demo) return [];

  try {
    const raw = await queryImages(cleanToken, zone.origin, zone.radiusMetres, limit);
    const inZone = [];
    for (const img of raw) {
      const coords = img?.computed_geometry?.coordinates;
      if (!Array.isArray(coords) || coords.length < 2) continue;
      const point = { lat: coords[1], lng: coords[0] };
      if (!zone.contains(point)) continue;
      inZone.push({
        id: img.id,
        lat: point.lat,
        lng: point.lng,
        isPano: Boolean(img.is_pano),
        sequence: img.sequence ?? null,
        compassAngle: Number.isFinite(img.computed_compass_angle)
          ? img.computed_compass_angle
          : (img.compass_angle ?? 0),
        qualityScore: img.quality_score ?? null,
        width: img.width ?? null,
        height: img.height ?? null,
      });
    }

    inZone.sort((a, b) => Number(b.isPano) - Number(a.isPano) || (b.qualityScore ?? 0) - (a.qualityScore ?? 0));
    const spread = [];
    const minSpacing = zone.radiusMetres > 800 ? 48 : 22;
    for (const vp of inZone) {
      const tooClose = spread.some((other) => haversineMetres(other, vp) < minSpacing);
      if (!tooClose) spread.push(vp);
      if (spread.length >= 48) break;
    }
    return spread;
  } catch {
    return [];
  }
}

/** Backwards-compatible helper returning only the best image ID string. */
export async function findImageNear(token, coords) {
  const match = await findBestStartImage(token, coords);
  return match.id;
}
