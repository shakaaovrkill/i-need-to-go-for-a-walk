// OpenStreetMap Overpass road-hierarchy intersection detection.
// Distinguishes genuine major road intersections (motorway/trunk/primary/secondary/tertiary
// or multi-street named crossings) from ordinary mid-block photo transitions.
// Falls back cleanly to Mapillary spatial-branch checks when offline/unavailable.
import { CONFIG } from './config.js';
import { distanceMetres } from './geo.js';

const MAJOR_CLASSES = new Set([
  'motorway', 'motorway_link', 'trunk', 'trunk_link',
  'primary', 'primary_link', 'secondary', 'secondary_link', 'tertiary', 'tertiary_link',
]);

const CLASS_RANK = {
  motorway: 6, trunk: 5, primary: 4, secondary: 3, tertiary: 2,
  unclassified: 1, residential: 1, pedestrian: 1,
};

const tileCache = new Map(); // rounded tileKey -> Promise<Intersection[]>

function tileKey({ lat, lng }) {
  // ~110 m buckets so nearby steps reuse one cached Overpass fetch.
  return `${lat.toFixed(3)},${lng.toFixed(3)}`;
}

/**
 * Pure function: extract major intersections from an Overpass JSON response (`elements`).
 * Looks for shared OSM node IDs where >= 2 distinct highway ways meet and either:
 *   - at least one way is major (`primary`, `secondary`, `tertiary`, `trunk`, `motorway`), OR
 *   - >= 3 distinct named roads intersect.
 */
export function extractMajorIntersections(overpassJson) {
  const ways = (overpassJson?.elements ?? []).filter(
    (el) => el?.type === 'way' && el.tags?.highway && Array.isArray(el.nodes) && Array.isArray(el.geometry),
  );
  if (!ways.length) return [];

  const nodeMap = new Map();
  for (const way of ways) {
    const hw = way.tags.highway;
    const baseHw = hw.replace(/_link$/, '');
    const roadName = (way.tags.name || way.tags.ref || `${baseHw}-${way.id}`).trim();
    const isMajor = MAJOR_CLASSES.has(hw);
    const rank = CLASS_RANK[baseHw] ?? 0;

    for (let i = 0; i < way.nodes.length && i < way.geometry.length; i += 1) {
      const nodeId = way.nodes[i];
      const pt = way.geometry[i];
      if (!Number.isFinite(pt?.lat) || !Number.isFinite(pt?.lon)) continue;
      if (!nodeMap.has(nodeId)) {
        nodeMap.set(nodeId, {
          id: `osm-${nodeId}`,
          lat: pt.lat,
          lng: pt.lon,
          roads: new Map(),
          maxRank: 0,
          hasMajor: false,
          wayCount: 0,
        });
      }
      const rec = nodeMap.get(nodeId);
      if (!rec.roads.has(roadName)) {
        rec.roads.set(roadName, { name: roadName, highway: baseHw, isMajor });
      }
      rec.wayCount += 1;
      if (isMajor) rec.hasMajor = true;
      if (rank > rec.maxRank) rec.maxRank = rank;
    }
  }

  const intersections = [];
  for (const rec of nodeMap.values()) {
    const roadCount = rec.roads.size;
    // Require genuinely distinct crossing streets (never a split/continued same-name road).
    if (roadCount >= 2 && (rec.hasMajor || roadCount >= 3)) {
      const names = [...rec.roads.values()]
        .map((r) => r.name)
        .filter((n) => !/^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|pedestrian)-/.test(n));
      intersections.push({
        id: rec.id,
        lat: rec.lat,
        lng: rec.lng,
        names: [...new Set(names)],
        roadCount,
        maxRank: rec.maxRank,
        isMajor: rec.hasMajor,
        source: 'osm',
      });
    }
  }
  return intersections;
}

/** Query Overpass for major intersections near `coords` (cached per ~110 m tile). */
export async function fetchMajorIntersections(coords) {
  if (!CONFIG.roads.enabled) return [];
  const key = tileKey(coords);
  if (tileCache.has(key)) return tileCache.get(key);

  const radius = CONFIG.roads.queryRadiusMetres;
  const query = `[out:json][timeout:8];way(around:${radius},${coords.lat},${coords.lng})["highway"~"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|pedestrian)$"];out tags geom;`;

  const promise = (async () => {
    try {
      const controller = new AbortController();
      const timer = globalThis.setTimeout?.(() => controller.abort(), 6500);
      const res = await fetch(CONFIG.roads.overpassUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
        body: `data=${encodeURIComponent(query)}`,
        signal: controller.signal,
      });
      if (timer) globalThis.clearTimeout?.(timer);
      if (!res.ok) return [];
      const json = await res.json();
      return extractMajorIntersections(json);
    } catch {
      return []; // Graceful fallback to Mapillary spatial-edge geometry.
    }
  })();

  tileCache.set(key, promise);
  return promise;
}

/**
 * Decide whether the companion should pause and ask "Which way should we go?" at the current position.
 * Pure & deterministic — tracks `askedIds` and `lastPromptDist` so each junction is asked ONCE.
 *
 * Returns `{ ask: boolean, id?, label?, source?, distanceMetres? }`.
 */
export function evaluateIntersectionPrompt({
  coords,
  intersections = [],
  navOptions = [],
  askedIds = new Set(),
  distanceWalked = 0,
  lastPromptDistance = -999,
  matchRadius = CONFIG.roads.intersectionMatchMetres,
  cooldownMetres = CONFIG.roads.minMajorCooldownMetres,
}) {
  // Never ask if there isn't a real choice (at least 2 supported directions).
  if (navOptions.length < 2) {
    return { ask: false, reason: 'single-option' };
  }
  if (distanceWalked - lastPromptDistance < cooldownMetres) {
    return { ask: false, reason: 'cooldown' };
  }

  // Prefer verified OSM major intersection match.
  let nearest = null;
  let nearestDist = Infinity;
  for (const inter of intersections) {
    if (askedIds.has(inter.id)) continue;
    const d = distanceMetres(coords, inter);
    if (d <= matchRadius && d < nearestDist) {
      nearest = inter;
      nearestDist = d;
    }
  }
  if (nearest) {
    const label = nearest.names.length >= 2
      ? `${nearest.names[0]} & ${nearest.names[1]}`
      : nearest.names[0] ?? 'Major intersection';
    return {
      ask: true,
      id: nearest.id,
      label,
      source: 'osm',
      distanceMetres: Math.round(nearestDist),
    };
  }

  // Documented geometric fallback: ONLY prompt if Mapillary reports genuine lateral
  // branch options (left or right turn/step) AND straight option exists.
  const hasLeft = navOptions.some((o) => o.kind === 'left');
  const hasRight = navOptions.some((o) => o.kind === 'right');
  const hasStraight = navOptions.some((o) => o.kind === 'straight');
  if (hasStraight && (hasLeft || hasRight)) {
    const bucketId = `geo-${coords.lat.toFixed(4)}-${coords.lng.toFixed(4)}`;
    if (askedIds.has(bucketId)) return { ask: false, reason: 'already-asked' };
    return {
      ask: true,
      id: bucketId,
      label: 'Cross street',
      source: 'mapillary-spatial-fallback',
      distanceMetres: 0,
    };
  }

  return { ask: false, reason: 'mid-block' };
}
