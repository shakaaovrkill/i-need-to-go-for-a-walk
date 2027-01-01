// Pure progressive geographical discovery engine (zero DOM imports).
// Upgraded for floating camera-aware discovery tags (NO boxy 3D building outlines):
//   - Checks BOTH horizontal azimuth FOV AND vertical pitch FOV so off-screen tags disappear.
//   - Applies conservative foreground-occlusion filtering when semantic detections exist on
//     the current image (honest fallback — Mapillary does not expose a full photographic depth map).
//   - Assigns clean category icons and occupant counts for multi-business buildings.
import { CONFIG, EXPLORATION_SETTINGS } from './config.js';
import { bearingBetweenLngLat, haversineMetres, shortestAngleDelta } from './geo.js';

/** Map a place record to a lightweight icon identifier for floating discovery tags. */
export function pickPlaceIconKey(place = {}) {
  const cat = String(place.category ?? '').toLowerCase();
  const name = String(place.name ?? '').toLowerCase();
  if (place.tier === 'institution') {
    if (cat.includes('bank') || name.includes('central bank') || name.includes('bank of ')) return 'bank';
    return 'institution';
  }
  if (cat.includes('hotel') || cat.includes('guest house') || cat.includes('hostel')) return 'hotel';
  if (cat.includes('stadium') || name.includes('stadium')) return 'stadium';
  if (cat.includes('restaurant') || cat.includes('café') || cat.includes('cafe') || cat.includes('bakery') || cat.includes('bar')) return 'dining';
  if (cat.includes('shopping') || cat.includes('mall') || cat.includes('supermarket') || cat.includes('market') || cat.includes('shop')) return 'shop';
  if (cat.includes('hospital') || cat.includes('clinic') || cat.includes('pharmacy')) return 'health';
  if (cat.includes('university') || cat.includes('school') || cat.includes('library')) return 'edu';
  if (place.tier === 'landmark') return 'landmark';
  return 'business';
}

/**
 * Project a bearing/elevation delta into normalized viewport coords [0..1]
 * using a clean rectilinear-friendly approximation for panoramic tags.
 */
function projectToViewport(azimuthDeltaDeg, pitchDeltaDeg, hFovDeg, vFovDeg) {
  const halfH = hFovDeg * 0.5;
  const halfV = vFovDeg * 0.5;
  const x = 0.5 + (azimuthDeltaDeg / halfH) * 0.45;
  // Screen y grows downward; positive pitchDelta = higher above horizon = smaller y.
  const y = 0.50 - (pitchDeltaDeg / halfV) * 0.38;
  return {
    screenX: Math.max(0.07, Math.min(0.93, x)),
    screenY: Math.max(0.14, Math.min(0.78, y)),
  };
}

/**
 * Conservative foreground occlusion test using current image semantic detections.
 * NOTE: Mapillary Graph API v4 does not provide full dense photographic depth maps.
 * When foreground objects (buses, trucks, large billboards, trees/poles) overlap a
 * projected background building tag in panoramic coordinates, hide/suppress the tag
 * rather than letting it visibly float through a foreground object.
 */
export function isOccludedByForegroundObject(placeBearing, imageCompass, distanceMetres, detections = []) {
  if (!Array.isArray(detections) || !detections.length) return false;
  if (distanceMetres < 16) return false; // Immediate building directly in front of camera

  const relFromCenter = shortestAngleDelta(imageCompass ?? 0, placeBearing);
  const normX = ((0.5 + relFromCenter / 360) % 1 + 1) % 1;

  for (const det of detections) {
    if (!det?.basicBbox) continue;
    const isBlocker = det.group === 'vehicle' || det.group === 'billboard'
      || /bus|truck|van|billboard|wall|fence|tree|banner/i.test(det.label ?? '');
    if (!isBlocker) continue;

    const { x1, x2, y1, y2 } = det.basicBbox;
    const width = x2 >= x1 ? (x2 - x1) : (1 - x1 + x2);
    const height = Math.max(0, y2 - y1);
    // Ignore tiny far-away detections; only block when a substantial foreground object covers the ray.
    if (width < 0.045 || height < 0.09) continue;

    const coversX = x2 >= x1
      ? (normX >= x1 && normX <= x2)
      : (normX >= x1 || normX <= x2);
    const coversHorizon = y1 <= 0.56 && y2 >= 0.34;
    if (coversX && coversHorizon) return true;
  }
  return false;
}

/**
 * Priority score (higher is better):
 *  1. Strictly closer to the camera inside buildingDiscoveryRadius.
 *  2. Centered inside the player's current viewing direction.
 *  3. Public institutions & landmarks slightly prioritized over tiny shops.
 *  4. Linked to a verified building footprint and richer public metadata.
 */
export function scoreDiscoveryCandidate(candidate, discoveryRadius) {
  const distNorm = Math.max(0, 1 - candidate.distance / Math.max(1, discoveryRadius));
  const gazeNorm = Math.max(0, 1 - Math.abs(candidate.azimuthDelta) / 62);
  const tierBonus = candidate.place.tier === 'institution' ? 0.22 : (candidate.place.tier === 'landmark' ? 0.14 : 0);
  const footprintBonus = candidate.place.hasBuildingFootprint ? 0.18 : 0;
  const infoBonus = Math.min(candidate.place.infoScore ?? 0, 8) * 0.03;
  const discoveredPenalty = candidate.isDiscovered ? -0.14 : 0;
  return distNorm * 0.44 + gazeNorm * 0.42 + tierBonus + footprintBonus + infoBonus + discoveredPenalty;
}

/**
 * Evaluate which establishments deserve floating camera-aware discovery tags
 * right now (strictly inside ExplorationZone, inside BOTH H & V camera FOV,
 * conservatively filtered against foreground detections).
 */
export function evaluateDiscovery({
  cameraCoords,
  cameraBearing = 0,
  cameraPitch = 0,
  imageCompass = 0,
  detections = [],
  zone,
  places = [],
  settings = EXPLORATION_SETTINGS,
  maxMarkers = CONFIG.discovery.maxVisibleMarkers,
  requireVisibility = settings.requireCameraVisibility,
} = {}) {
  const empty = {
    visibleMarkers: [],
    activeCandidate: null,
    newlyInView: [],
    counts: { inZone: 0, inRange: 0, occluded: 0, discovered: zone?.discoveredIds?.size ?? 0 },
  };
  if (!cameraCoords || !zone || !Array.isArray(places) || places.length === 0) {
    return empty;
  }

  const discoveryRadius = Number(settings.buildingDiscoveryRadius) || EXPLORATION_SETTINGS.buildingDiscoveryRadius;
  const { notifyHalfFovDeg, markerHalfFovDeg, horizontalFovDeg, verticalFovDeg } = CONFIG.discovery;
  const vHalfFov = verticalFovDeg * 0.52;

  let inZoneCount = 0;
  let inRangeCount = 0;
  let occludedCount = 0;
  const eligible = [];

  for (const place of places) {
    // HARD BOUNDARY: never expose establishments outside the active exploration zone.
    if (!zone.contains(place)) continue;
    inZoneCount += 1;

    const distance = haversineMetres(cameraCoords, place);
    // Allow slightly longer sightline for major public institutions/landmarks inside zone.
    const maxSight = (place.tier === 'institution' || place.tier === 'landmark')
      ? Math.max(discoveryRadius, Math.min(130, discoveryRadius * 1.45))
      : discoveryRadius;
    if (distance > maxSight) continue;
    inRangeCount += 1;

    const bearing = bearingBetweenLngLat(cameraCoords, place);
    const azimuthDelta = shortestAngleDelta(cameraBearing, bearing);
    const absAz = Math.abs(azimuthDelta);

    // Estimate comfortable tag anchor near upper-mid facade (keeps ground/street clear).
    const targetHeight = Math.min(28, (place.estHeightMetres ?? 12) * 0.52);
    const elevDeg = (Math.atan2(targetHeight - 2.0, Math.max(8, distance)) * 180) / Math.PI;
    const pitchDelta = elevDeg - cameraPitch;
    const absPitch = Math.abs(pitchDelta);

    const inMarkerFov = absAz <= markerHalfFovDeg && absPitch <= vHalfFov + 10;
    const inNotifyFov = absAz <= notifyHalfFovDeg && absPitch <= vHalfFov;
    if (requireVisibility && !inMarkerFov) continue;

    // Conservative foreground occlusion check (hides tag if a large vehicle/billboard blocks it).
    if (requireVisibility && isOccludedByForegroundObject(bearing, imageCompass, distance, detections)) {
      occludedCount += 1;
      continue;
    }

    const isDismissed = zone.isDismissed(place.id);
    const isDiscovered = zone.discoveredIds.has(place.id);
    const { screenX, screenY } = projectToViewport(azimuthDelta, pitchDelta, horizontalFovDeg, verticalFovDeg);
    const visibilityConfidence = (absAz <= 32 && absPitch <= vHalfFov * 0.72)
      ? 'clear'
      : (absAz <= markerHalfFovDeg * 0.85 ? 'peripheral' : 'uncertain');

    const candidate = {
      place,
      distance,
      bearing,
      azimuthDelta,
      pitchDelta,
      inNotifyFov,
      isDismissed,
      isDiscovered,
      visibilityConfidence,
      iconKey: pickPlaceIconKey(place),
      occupantCount: Array.isArray(place.businesses) ? place.businesses.length : 0,
      screenX,
      screenY,
    };
    candidate.score = scoreDiscoveryCandidate(candidate, maxSight);
    eligible.push(candidate);
  }

  eligible.sort((a, b) => b.score - a.score);

  // Keep tags calm & uncluttered (slightly fewer on screen than big old boxes).
  const cap = Math.min(maxMarkers, 6);
  const visibleMarkers = eligible
    .filter((c) => !c.isDismissed)
    .slice(0, cap);

  // Gently stagger nearby tags so they never overlap each other.
  for (let i = 0; i < visibleMarkers.length; i += 1) {
    for (let j = 0; j < i; j += 1) {
      const dx = Math.abs(visibleMarkers[i].screenX - visibleMarkers[j].screenX);
      const dy = Math.abs(visibleMarkers[i].screenY - visibleMarkers[j].screenY);
      if (dx < 0.16 && dy < 0.068) {
        const shift = (i % 2 === 0 ? -1 : 1) * 0.072;
        visibleMarkers[i].screenY = Math.max(0.14, Math.min(0.76, visibleMarkers[j].screenY + shift));
      }
    }
  }

  const newlyInView = eligible.filter((c) => !c.isDismissed && (!requireVisibility || c.inNotifyFov));
  const activeCandidate = newlyInView.find((c) => !zone.hasNotified(c.place.id)) ?? null;

  return {
    visibleMarkers,
    activeCandidate,
    newlyInView,
    counts: {
      inZone: inZoneCount,
      inRange: inRangeCount,
      occluded: occludedCount,
      discovered: zone.discoveredIds.size,
    },
  };
}
