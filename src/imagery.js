// The only file that calls the Mapillary Graph API v4.
import { CONFIG } from './config.js';
import { bboxAround, distanceMetres, rankImages } from './geo.js';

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
      'The Mapillary client token could not be verified. Check src/config.js or try the demo street.',
    );
  }
  if (/failed to fetch|networkerror|load failed/i.test(msg)) {
    return new ImageryError(
      'NETWORK_ERROR',
      'Could not reach Mapillary right now. Check your internet connection or try the demo street.',
    );
  }
  return new ImageryError('UNKNOWN', msg);
}

async function queryImages(token, coords, radiusMetres, limit = CONFIG.searchResultLimit) {
  const url = new URL('https://graph.mapillary.com/images');
  url.search = new URLSearchParams({
    access_token: token,
    fields: 'id,is_pano,sequence,compass_angle,computed_geometry',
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
      `Mapillary returned status ${res.status}. Please try again or enter the demo street.`,
    );
  }

  const body = await res.json();
  return Array.isArray(body?.data) ? body.data : [];
}

/**
 * Search outward across expanding radii to find the strongest starting photo near `coords`.
 * Prefers 360-degree panoramas that belong to connected sequences so walking works smoothly.
 * Returns { id, isPano, sequence, compassAngle, lat, lng, distanceMetres, radiusSearched }.
 */
export async function findBestStartImage(token, coords, { onProgress } = {}) {
  const cleanToken = (token ?? '').trim();
  if (!cleanToken) {
    throw new ImageryError(
      'NO_TOKEN',
      'No Mapillary client token is configured yet. Add your public token in src/config.js or enter the demo street.',
    );
  }

  const radii = CONFIG.searchRadiiMetres;
  let bestFlat = null;

  for (const radius of radii) {
    onProgress?.(`Searching within ${radius} m…`);
    const candidates = await queryImages(cleanToken, coords, radius);
    if (!candidates.length) continue;

    const ranked = rankImages(candidates, coords);
    const top = ranked[0];
    if (!top) continue;

    const [lng, lat] = top.computed_geometry.coordinates;
    const match = {
      id: top.id,
      isPano: Boolean(top.is_pano),
      sequence: top.sequence ?? null,
      compassAngle: top.compass_angle ?? 0,
      lat,
      lng,
      distanceMetres: Math.round(distanceMetres(coords, { lat, lng })),
      radiusSearched: radius,
    };

    // Return immediately once we find a connected 360-degree panorama.
    if (match.isPano) return match;
    // Otherwise remember the closest flat photo and keep widening briefly for a 360°.
    if (!bestFlat || match.distanceMetres < bestFlat.distanceMetres) {
      bestFlat = match;
    }
  }

  if (bestFlat) return bestFlat;

  throw new ImageryError(
    'NO_COVERAGE',
    `No Mapillary imagery was found within ${radii[radii.length - 1]} m of this location. Try another spot or the demo street.`,
  );
}

/** Backwards-compatible helper returning only the best image ID string. */
export async function findImageNear(token, coords) {
  const match = await findBestStartImage(token, coords);
  return match.id;
}
