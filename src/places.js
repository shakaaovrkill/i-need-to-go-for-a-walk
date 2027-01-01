// Bounded neighbourhood geocoding, Photon live autocomplete,
// multi-mirror Overpass building & business loading (including OSM relations!),
// spatial tile indexing, TTL caching, request deduplication, rate limiting,
// and accurate building <-> business association.
//
// Zero paid APIs, zero external uploads, strictly bounded to the active ExplorationZone.
// Policy: uses Photon (komoot) for live autocomplete — NEVER public Nominatim.
import { CONFIG } from './config.js';
import {
  approxPolygonAreaM2,
  haversineMetres,
  parseLatLng,
  pointInPolygon,
  polygonCentroid,
  tilesIntersectingRadius,
  validateCoordinateQuery,
} from './geo.js';
import {
  fetchWithTimeout,
  fuzzySimilarity,
  groupSmartSearchResults,
  interpretSmartQuery,
} from './search-intel.js';

const CATEGORY_MAP = [
  ['tourism', 'hotel', 'Hotel'],
  ['tourism', 'motel', 'Hotel'],
  ['tourism', 'guest_house', 'Guest House'],
  ['tourism', 'hostel', 'Hostel'],
  ['tourism', 'museum', 'Museum'],
  ['tourism', 'attraction', 'Attraction'],
  ['tourism', 'gallery', 'Gallery'],
  ['tourism', 'viewpoint', 'Viewpoint'],
  ['amenity', 'restaurant', 'Restaurant'],
  ['amenity', 'cafe', 'Café'],
  ['amenity', 'bar', 'Bar'],
  ['amenity', 'pub', 'Pub'],
  ['amenity', 'fast_food', 'Quick Bite'],
  ['amenity', 'bakery', 'Bakery'],
  ['amenity', 'bank', 'Bank'],
  ['amenity', 'pharmacy', 'Pharmacy'],
  ['amenity', 'hospital', 'Hospital'],
  ['amenity', 'clinic', 'Clinic'],
  ['amenity', 'theatre', 'Theatre'],
  ['amenity', 'cinema', 'Cinema'],
  ['amenity', 'library', 'Library'],
  ['amenity', 'university', 'University'],
  ['amenity', 'school', 'School'],
  ['amenity', 'place_of_worship', 'Place of Worship'],
  ['amenity', 'marketplace', 'Market'],
  ['amenity', 'post_office', 'Post Office'],
  ['amenity', 'courthouse', 'Courthouse'],
  ['amenity', 'embassy', 'Embassy'],
  ['amenity', 'townhall', 'City Hall'],
  ['amenity', 'parliament', 'Parliament'],
  ['shop', 'mall', 'Shopping Centre'],
  ['shop', 'department_store', 'Department Store'],
  ['shop', 'supermarket', 'Supermarket'],
  ['shop', 'convenience', 'Convenience Store'],
  ['shop', 'clothes', 'Clothing Shop'],
  ['shop', 'books', 'Bookshop'],
  ['shop', 'coffee', 'Coffee Shop'],
  ['shop', 'electronics', 'Electronics'],
  ['shop', 'jewelry', 'Jewellery'],
  ['shop', 'bakery', 'Bakery'],
  ['leisure', 'stadium', 'Stadium'],
  ['leisure', 'park', 'Park'],
  ['leisure', 'fitness_centre', 'Fitness Centre'],
  ['building', 'hotel', 'Hotel'],
  ['building', 'retail', 'Shopping Centre'],
  ['building', 'commercial', 'Commercial Building'],
  ['building', 'office', 'Office Building'],
  ['building', 'public', 'Public Building'],
  ['building', 'civic', 'Civic Building'],
  ['building', 'government', 'Government Building'],
  ['building', 'university', 'University Building'],
  ['building', 'hospital', 'Hospital'],
  ['building', 'stadium', 'Stadium'],
];

const COUNTRY_KEYWORDS = [
  'uganda', 'kenya', 'tanzania', 'rwanda', 'ethiopia', 'nigeria', 'ghana', 'south africa', 'egypt', 'morocco',
  'china', 'japan', 'india', 'indonesia', 'thailand', 'singapore', 'malaysia', 'south korea',
  'united states', 'usa', 'us', 'america', 'canada', 'mexico', 'brazil', 'peru', 'argentina',
  'united kingdom', 'uk', 'england', 'france', 'germany', 'italy', 'spain', 'netherlands', 'switzerland',
  'uae', 'united arab emirates', 'dubai', 'australia', 'new zealand',
];

const EXPLICIT_CITY_QUALIFIERS = [
  'tokyo', 'london', 'paris', 'new york', 'nyc', 'manhattan', 'kampala', 'entebbe', 'jinja',
  'nairobi', 'mombasa', 'kigali', 'dar es salaam', 'lagos', 'accra', 'johannesburg', 'cape town',
  'cairo', 'dubai', 'abu dhabi', 'singapore', 'bangkok', 'seoul', 'beijing', 'shanghai',
  'mumbai', 'delhi', 'sydney', 'melbourne', 'toronto', 'vancouver', 'los angeles', 'chicago',
  'san francisco', 'miami', 'berlin', 'munich', 'rome', 'milan', 'madrid', 'barcelona', 'amsterdam', 'zurich',
];

const FAMOUS_LANDMARKS = [
  'great wall', 'eiffel tower', 'burj khalifa', 'statue of liberty', 'times square',
  'colosseum', 'taj mahal', 'pyramids of giza', 'machu picchu', 'big ben', 'buckingham palace',
  'white house', 'empire state', 'sydney opera', 'golden gate', 'niagara falls', 'louvre',
  'mount everest', 'petra', 'christ the redeemer', 'acropolis', 'stonehenge', 'sagrada familia',
];

const CATEGORY_QUERY_KEYWORDS = [
  { key: 'stadium', re: /\b(stadium|arena|coliseum|ground)\b/i },
  { key: 'hotel', re: /\b(hotel|resort|inn|lodge|marriott|hilton|serena|sheraton|hyatt|radisson|kempinski)\b/i },
  { key: 'bank', re: /\b(bank|reserve|central bank)\b/i },
  { key: 'restaurant', re: /\b(restaurant|cafe|café|bistro|diner|grill|bakery|kfc|mcdonald|burger|pizza)\b/i },
  { key: 'museum', re: /\b(museum|gallery|palace|monument|memorial)\b/i },
  { key: 'mall', re: /\b(mall|shopping|arcade|plaza|centre|center|market)\b/i },
  { key: 'government', re: /\b(parliament|ministry|embassy|state house|white house|city hall|court|capitol)\b/i },
  { key: 'airport', re: /\b(airport|international airport)\b/i },
  { key: 'university', re: /\b(university|college|campus)\b/i },
];

const COUNTRY_ALIAS_MATCH = {
  usa: ['united states', 'usa', 'us'],
  us: ['united states', 'usa', 'us'],
  america: ['united states'],
  uk: ['united kingdom', 'uk'],
  england: ['united kingdom'],
  dubai: ['united arab emirates', 'uae'],
  uae: ['united arab emirates', 'uae'],
};

function titleCase(str) {
  return String(str ?? '')
    .replace(/[_-]+/g, ' ')
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

/** Validate external website URLs safely (allow http/https only). */
export function sanitizePublicUrl(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  try {
    const candidate = /^https?:\/\//i.test(s) ? s : `https://${s}`;
    const u = new URL(candidate);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    return u.href;
  } catch {
    return null;
  }
}

/**
 * Parse natural location query into semantic intent:
 *   - Explicit country/city/region qualifier (overrides camera & user location bias!)
 *   - Category hint (stadium, hotel, bank, etc.)
 *   - Whether user asked specifically "near me"
 *   - Whether it's a globally famous landmark
 */
export function parseLocationQuery(raw) {
  const clean = String(raw ?? '').trim();
  const nearMeRequested = /\b(near me|nearby|around me|my area)\b/i.test(clean);
  const cleanedForLookup = clean.replace(/\b(near me|around me)\b/gi, '').replace(/\s+/g, ' ').trim() || clean;
  const lower = cleanedForLookup.toLowerCase();

  const countryMatches = COUNTRY_KEYWORDS.filter((c) => {
    const re = new RegExp(`\\b${c.replace(/\s+/g, '\\s+')}\\b`, 'i');
    return re.test(lower);
  });
  const country = countryMatches.sort((a, b) => b.length - a.length)[0] ?? null;

  const cityMatches = EXPLICIT_CITY_QUALIFIERS.filter((c) => {
    const re = new RegExp(`\\b${c.replace(/\s+/g, '\\s+')}\\b`, 'i');
    return re.test(lower);
  });
  const explicitCity = cityMatches.sort((a, b) => b.length - a.length)[0] ?? null;

  const isGlobalLandmark = FAMOUS_LANDMARKS.some((lm) => lower.includes(lm));
  const categoryHint = CATEGORY_QUERY_KEYWORDS.find((c) => c.re.test(lower))?.key ?? null;

  let brandHint = null;
  const brandMatch = lower.match(/\b(marriott|hilton|serena|sheraton|hyatt|radisson|kempinski|speke|protea|mestil|golden tulip|fairmont|four seasons|ritz|kfc|mcdonald|starbucks|subway|burger king)\b/i);
  if (brandMatch) brandHint = brandMatch[1].toLowerCase();

  const hasExplicitPlaceQualifier = Boolean(country || explicitCity || isGlobalLandmark);

  return {
    raw: clean,
    lookupQuery: cleanedForLookup,
    lower,
    country,
    explicitCity,
    categoryHint,
    brandHint,
    nearMeRequested,
    isGlobalLandmark,
    shouldUseCameraBias: nearMeRequested || !hasExplicitPlaceQualifier,
  };
}

const KNOWN_COMPANY_RE = /\b(google|microsoft|apple|amazon|meta|nvidia|tesla|ibm|oracle|samsung|sony|toyota|uber|mtn|airtel|stanbic|barclays|citibank|jpmorgan|goldman|shell|nestle|unilever|coca[- ]?cola|starbucks|mcdonald|nike|adidas)\b/i;

/**
 * Classify user search intent (company, hotel, restaurant, landmark, building, institution,
 * stadium, mall, coordinates, or general place) to enable grouped suggestions.
 */
export function classifySearchIntent(raw) {
  const clean = String(raw ?? '').trim();
  const coordCheck = validateCoordinateQuery(clean);
  if (coordCheck.looksLikeCoord) return coordCheck.valid ? 'coordinates' : 'invalid-coordinates';

  const parsed = parseLocationQuery(clean);
  if (KNOWN_COMPANY_RE.test(clean) && !parsed.categoryHint) return 'company';
  if (parsed.categoryHint) return parsed.categoryHint;
  if (parsed.isGlobalLandmark) return 'landmark';
  if (/\b(company|corp|inc|ltd|llc|hq|headquarters|offices?|data\s*cent(er|re))\b/i.test(clean)) return 'company';
  if (/\b(building|tower|house|plaza|block)\b/i.test(clean)) return 'building';
  if (parsed.country && clean.split(/\s+/).length <= 2) return 'region';
  return 'place';
}

/**
 * Organise flat autocomplete results into clear labelled groups:
 *   - 'Companies & organisations'
 *   - 'Places & facilities'
 *   - 'Related locations'
 */
export function groupSearchResults(items = [], query = '') {
  const intent = classifySearchIntent(query);
  const companies = [];
  const places = [];
  const related = [];

  for (const item of items) {
    if (!item) continue;
    const label = `${item.shortName ?? ''} ${item.subtitle ?? ''} ${item.osmValue ?? ''} ${item.resultType ?? ''}`.toLowerCase();
    if (item.resultType === 'company' || /\b(hq|headquarters|campus|office|company|corporation|llc)\b/.test(label)) {
      companies.push(item);
    } else if (/\b(store|visitor|hotel|stadium|museum|mall|restaurant|bank|embassy|parliament|monument|tower|building|attraction|park|university)\b/.test(label)) {
      places.push(item);
    } else if (intent === 'company' && companies.length > 0) {
      related.push(item);
    } else {
      places.push(item);
    }
  }

  const groups = [];
  if (companies.length) groups.push({ id: 'companies', label: 'Companies & organisations', items: companies });
  if (places.length) groups.push({ id: 'places', label: 'Places & facilities', items: places });
  if (related.length) groups.push({ id: 'related', label: 'Related locations', items: related });
  return groups;
}

/** Classify an OSM tag set into a clean human-readable category string. */
export function classifyOsmCategory(tags = {}) {
  for (const [key, val, label] of CATEGORY_MAP) {
    if (tags[key] === val) return label;
  }
  if (tags.office) return 'Office';
  if (tags.historic) return 'Historic Landmark';
  if (tags.tourism) return titleCase(tags.tourism);
  if (tags.shop) return tags.shop === 'yes' ? 'Shop' : `${titleCase(tags.shop)} Shop`;
  if (tags.amenity) return titleCase(tags.amenity);
  if (tags.healthcare) return titleCase(tags.healthcare);
  if (tags.craft) return titleCase(tags.craft);
  if (tags.leisure) return titleCase(tags.leisure);
  if (tags.building && tags.building !== 'yes') return titleCase(tags.building);
  if (tags.building) return 'Building';
  return 'Establishment';
}

/**
 * Classify place marker tier for the minimap hierarchy:
 *   - 'institution' (red): nationally significant / major public & civic institutions
 *     (public identity & general location only; never security or operational details).
 *   - 'landmark' (gold): major hotels, shopping centres, stadiums, cultural/entertainment venues.
 *   - 'commercial' (blue): ordinary restaurants, shops, offices, retail banks, local businesses.
 */
export function classifyPlaceTier(tags = {}) {
  const name = String(tags.name ?? '').toLowerCase();
  const amenity = String(tags.amenity ?? '');
  const office = String(tags.office ?? '');
  const building = String(tags.building ?? '');
  const landuse = String(tags.landuse ?? '');

  if (
    office === 'government'
    || building === 'government'
    || building === 'civic'
    || building === 'public'
    || amenity === 'courthouse'
    || amenity === 'embassy'
    || amenity === 'townhall'
    || amenity === 'parliament'
    || landuse === 'military'
    || Boolean(tags.military)
    || /\b(parliament|presidential|state house|white house|ministry of|central bank|bank of uganda|federal reserve|city hall|supreme court|high court|embassy|capitol|national assembly|treasury)\b/.test(name)
  ) {
    return 'institution';
  }

  if (
    tags.tourism === 'hotel'
    || tags.tourism === 'museum'
    || tags.tourism === 'attraction'
    || tags.tourism === 'gallery'
    || tags.shop === 'mall'
    || tags.shop === 'department_store'
    || amenity === 'theatre'
    || amenity === 'university'
    || amenity === 'hospital'
    || amenity === 'marketplace'
    || building === 'hotel'
    || building === 'cathedral'
    || building === 'stadium'
    || tags.leisure === 'stadium'
    || Boolean(tags.historic)
    || /\b(stadium|national museum|cathedral|opera house|convention centre|convention center)\b/.test(name)
  ) {
    return 'landmark';
  }

  return 'commercial';
}

function formatAddress(tags = {}) {
  const parts = [];
  const line1 = [tags['addr:housenumber'], tags['addr:street']].filter(Boolean).join(' ').trim();
  if (line1) parts.push(line1);
  if (tags['addr:suburb'] && !parts.includes(tags['addr:suburb'])) parts.push(tags['addr:suburb']);
  if (tags['addr:city']) parts.push(tags['addr:city']);
  return parts.join(', ');
}

function computeInfoScore(tags = {}) {
  let score = 0;
  if (tags.name) score += 2;
  if (tags.website || tags['contact:website']) score += 2;
  if (tags.phone || tags['contact:phone']) score += 1;
  if (tags.opening_hours) score += 1;
  if (tags['addr:street']) score += 1;
  if (tags.description || tags.cuisine || tags.stars) score += 1;
  if (tags.wikidata) score += 2;
  if (tags.tourism === 'hotel' || tags.tourism === 'attraction' || tags.shop === 'mall' || tags.leisure === 'stadium') score += 1;
  return score;
}

function extractPoiFields(el, coords) {
  const tags = el.tags ?? {};
  const website = sanitizePublicUrl(tags.website || tags['contact:website'] || tags.url);
  const phone = (tags.phone || tags['contact:phone'] || '').trim() || null;
  const email = (tags.email || tags['contact:email'] || '').trim() || null;
  const heightM = Number.parseFloat(tags.height);
  const levels = Number.parseInt(tags['building:levels'], 10);
  const estHeight = Number.isFinite(heightM) && heightM > 2
    ? heightM
    : (Number.isFinite(levels) && levels > 0 ? levels * 3.8 + 1.5 : 14);

  return {
    id: `${el.type}-${el.id}`,
    osmType: el.type,
    osmId: el.id,
    name: (tags.name || '').trim(),
    brand: (tags.brand || '').trim() || null,
    brandWikidata: tags['brand:wikidata'] || null,
    category: classifyOsmCategory(tags),
    tier: classifyPlaceTier(tags),
    wikidata: tags.wikidata || null,
    address: formatAddress(tags),
    openingHours: (tags.opening_hours || '').trim() || null,
    phone,
    email,
    website,
    cuisine: tags.cuisine ? titleCase(tags.cuisine.split(';')[0]) : null,
    stars: tags.stars ? String(tags.stars).trim() : null,
    description: (tags.description || '').trim() || null,
    lat: coords.lat,
    lng: coords.lng,
    estHeightMetres: Math.min(180, estHeight),
    infoScore: computeInfoScore(tags),
    source: 'openstreetmap',
  };
}

function isBusinessTagSet(tags = {}) {
  return Boolean(
    tags.amenity
    || tags.shop
    || tags.tourism
    || tags.office
    || tags.healthcare
    || tags.craft
    || tags.historic
    || tags.military
    || (tags.leisure && tags.leisure !== 'pitch'),
  );
}

/**
 * Pure parser & associator: turns raw Overpass JSON elements (nodes, ways, AND relations!)
 * into clean, deduplicated place records where businesses link accurately to buildings.
 */
export function parseAndAssociatePlaces(overpassJson, {
  snapMetres = CONFIG.places.buildingSnapMetres,
} = {}) {
  const elements = Array.isArray(overpassJson?.elements) ? overpassJson.elements : [];
  const buildings = [];
  const pois = [];

  for (const el of elements) {
    if (!el?.tags) continue;
    if (el.type === 'way' && el.tags.building && Array.isArray(el.geometry) && el.geometry.length >= 3) {
      const centroid = polygonCentroid(el.geometry)
        ?? (el.center ? { lat: el.center.lat, lng: el.center.lon } : null);
      if (!centroid) continue;
      const footprint = el.geometry.map((pt) => ({ lat: pt.lat, lng: pt.lon }));
      buildings.push({
        id: `way-${el.id}`,
        osmType: 'way',
        osmId: el.id,
        tags: el.tags,
        footprint,
        centroid,
        areaM2: approxPolygonAreaM2(footprint),
        businesses: [],
      });
    } else if (
      (el.type === 'node' || el.type === 'way' || el.type === 'relation')
      && el.tags.name
      && (isBusinessTagSet(el.tags) || el.tags.building)
    ) {
      const lat = el.type === 'node' ? el.lat : el.center?.lat;
      const lng = el.type === 'node' ? el.lon : el.center?.lon;
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      pois.push(extractPoiFields(el, { lat, lng }));
    }
  }

  buildings.sort((a, b) => a.areaM2 - b.areaM2);

  const standalone = [];
  for (const poi of pois) {
    let matched = buildings.find((b) => pointInPolygon(poi, b.footprint));
    let association = matched ? 'building-interior' : null;

    if (!matched) {
      let bestDist = snapMetres;
      for (const b of buildings) {
        const d = haversineMetres(poi, b.centroid);
        if (d <= bestDist) {
          bestDist = d;
          matched = b;
          association = 'building-adjacent';
        }
      }
    }

    if (matched) {
      matched.businesses.push({ ...poi, association });
    } else {
      standalone.push({
        ...poi,
        association: 'standalone-poi',
        hasBuildingFootprint: false,
        buildingId: null,
        buildingName: null,
        businesses: [],
      });
    }
  }

  const results = [];
  for (const b of buildings) {
    const bHasName = Boolean(b.tags.name && b.tags.name.trim());
    const bIsEstablishment = isBusinessTagSet(b.tags) || classifyPlaceTier(b.tags) !== 'commercial';

    if (b.businesses.length > 0) {
      const buildingLabel = bHasName ? b.tags.name.trim() : null;
      for (const biz of b.businesses) {
        results.push({
          ...biz,
          hasBuildingFootprint: true,
          buildingId: b.id,
          buildingName: buildingLabel,
          businesses: [],
        });
      }
      if (bHasName && bIsEstablishment) {
        const dup = b.businesses.some(
          (x) => x.name.toLowerCase() === b.tags.name.trim().toLowerCase(),
        );
        if (!dup) {
          const self = extractPoiFields({ type: 'way', id: b.osmId, tags: b.tags }, b.centroid);
          results.push({
            ...self,
            association: 'building-self',
            hasBuildingFootprint: true,
            buildingId: b.id,
            buildingName: self.name,
            businesses: b.businesses.slice(0, 8).map((x) => ({ id: x.id, name: x.name, category: x.category })),
          });
        }
      }
    } else if (bHasName) {
      const self = extractPoiFields({ type: 'way', id: b.osmId, tags: b.tags }, b.centroid);
      results.push({
        ...self,
        association: 'building-self',
        hasBuildingFootprint: true,
        buildingId: b.id,
        buildingName: self.name,
        businesses: [],
      });
    }
  }

  return deduplicatePlaces([...results, ...standalone]);
}

/** Deduplicate place records by OSM ID or matching normalized name within 22 m. */
export function deduplicatePlaces(records) {
  const byId = new Map();
  const output = [];

  for (const rec of records ?? []) {
    if (!rec?.id || !rec.name) continue;
    if (byId.has(rec.id)) continue;

    const normName = rec.name.trim().toLowerCase();
    const nearDup = output.find(
      (other) => other.name.trim().toLowerCase() === normName
        && haversineMetres(other, rec) < 22,
    );
    if (nearDup) {
      if ((rec.infoScore ?? 0) > (nearDup.infoScore ?? 0)) {
        const idx = output.indexOf(nearDup);
        output[idx] = rec;
        byId.set(rec.id, rec);
      }
      continue;
    }

    byId.set(rec.id, rec);
    output.push(rec);
  }
  return output;
}

/**
 * Spatial tile-indexed repository with multi-mirror Overpass rotation,
 * zone-wide landmark overview loading, TTL caching, in-flight deduplication,
 * concurrency cap, rate limiting, and strict exploration-zone clamping.
 */
export class PlacesRepository {
  constructor({
    fetchFn = globalThis.fetch,
    overpassMirrors = CONFIG.places.overpassMirrors,
    overpassUrl = null,
    tileSizeDeg = CONFIG.places.tileSizeDeg,
    cacheTtlMs = CONFIG.places.cacheTtlMs,
    minRequestIntervalMs = CONFIG.places.minRequestIntervalMs,
    maxConcurrentRequests = CONFIG.places.maxConcurrentRequests,
    nowFn = () => Date.now(),
  } = {}) {
    this.fetchFn = fetchFn;
    this.overpassMirrors = overpassUrl ? [overpassUrl] : [...overpassMirrors];
    this.mirrorIndex = 0;
    this.tileSizeDeg = tileSizeDeg;
    this.cacheTtlMs = cacheTtlMs;
    this.minRequestIntervalMs = minRequestIntervalMs;
    this.maxConcurrentRequests = maxConcurrentRequests;
    this.nowFn = nowFn;

    this.tileCache = new Map();
    this.overviewCache = new Map();
    this.inFlight = new Map();
    this.queue = [];
    this.activeCount = 0;
    this.lastRequestAt = 0;
    this.backoffUntil = 0;
    this.staleAfterMs = Math.round(cacheTtlMs * 0.5);
    this.diagnostics = {
      totalRetrieved: 0,
      classified: 0,
      excludedOutsideZone: 0,
      lastRefreshAt: null,
      activeMirror: this.overpassMirrors[0] ?? null,
    };
  }

  /** Return all currently cached records (tiles + zone overviews) inside `zone`. */
  getCachedInZone(zone) {
    const now = this.nowFn();
    const collected = [];
    for (const entry of this.tileCache.values()) {
      if (entry.expiresAt <= now) continue;
      for (const rec of entry.records) {
        if (zone.contains(rec)) collected.push(rec);
      }
    }
    for (const entry of this.overviewCache.values()) {
      if (entry.expiresAt <= now) continue;
      for (const rec of entry.records) {
        if (zone.contains(rec)) collected.push(rec);
      }
    }
    return deduplicatePlaces(collected);
  }

  /**
   * Lightweight single query for major named public institutions & landmarks across
   * the FULL exploration zone so red/gold minimap markers and Nearby Places populate
   * immediately (even outside the 200 m tile preload ring around the camera).
   */
  async loadZoneOverview(zone) {
    if (!zone || zone.origin.demo) return [];
    const key = `ov:${zone.origin.lat.toFixed(3)}:${zone.origin.lng.toFixed(3)}:${zone.radiusMetres}`;
    const now = this.nowFn();
    const cached = this.overviewCache.get(key);
    if (cached && cached.expiresAt > now) return this.getCachedInZone(zone);
    if (this.inFlight.has(key)) return this.inFlight.get(key);

    const dLat = zone.radiusMetres / 111320;
    const dLng = zone.radiusMetres / Math.max(1000, 111320 * Math.cos((zone.origin.lat * Math.PI) / 180));
    const bbox = [
      (zone.origin.lat - dLat).toFixed(5),
      (zone.origin.lng - dLng).toFixed(5),
      (zone.origin.lat + dLat).toFixed(5),
      (zone.origin.lng + dLng).toFixed(5),
    ].join(',');

    const query = [
      '[out:json][timeout:10];(',
      `nwr["name"]["office"="government"](${bbox});`,
      `nwr["name"]["building"~"government|civic|public|hotel|stadium|cathedral"](${bbox});`,
      `nwr["name"]["amenity"~"courthouse|embassy|townhall|parliament|theatre|university|hospital|marketplace|bank"](${bbox});`,
      `nwr["name"]["tourism"~"hotel|museum|attraction|gallery"](${bbox});`,
      `nwr["name"]["shop"~"mall|department_store"](${bbox});`,
      `nwr["name"]["leisure"="stadium"](${bbox});`,
      `nwr["name"]["historic"](${bbox});`,
      `nwr["name"]["landuse"="military"](${bbox});`,
      ');out tags center;',
    ].join('');

    const p = this._runOverpassWithMirrors(query)
      .then((json) => {
        const rawParsed = json ? parseAndAssociatePlaces(json) : [];
        const inside = rawParsed.filter((r) => zone.contains(r));
        this.diagnostics.totalRetrieved += rawParsed.length;
        this.diagnostics.classified += inside.length;
        this.diagnostics.excludedOutsideZone += Math.max(0, rawParsed.length - inside.length);
        this.diagnostics.lastRefreshAt = new Date(this.nowFn()).toISOString();
        this.overviewCache.set(key, {
          fetchedAt: this.nowFn(),
          expiresAt: this.nowFn() + this.cacheTtlMs,
          records: inside,
        });
        return this.getCachedInZone(zone);
      })
      .finally(() => this.inFlight.delete(key));

    this.inFlight.set(key, p);
    return p;
  }

  /**
   * Stale-while-revalidate helper: returns cached records immediately while quietly
   * triggering a background refresh if tiles or overviews are older than `staleAfterMs`.
   */
  async revalidateIfStale(zone, cameraCoords, radiusMetres, { onUpdate } = {}) {
    if (!zone || zone.origin.demo) return this.getCachedInZone(zone);
    const now = this.nowFn();
    const ovKey = `ov:${zone.origin.lat.toFixed(3)}:${zone.origin.lng.toFixed(3)}:${zone.radiusMetres}`;
    const ov = this.overviewCache.get(ovKey);
    const ovStale = !ov || (now - ov.fetchedAt) >= this.staleAfterMs;
    if (ovStale && !this.inFlight.has(ovKey)) {
      this.overviewCache.delete(ovKey);
      this.loadZoneOverview(zone).then((updated) => onUpdate?.(updated)).catch(() => {});
    }
    const tiles = tilesIntersectingRadius(cameraCoords, radiusMetres, {
      tileSizeDeg: this.tileSizeDeg,
      zoneOrigin: zone.origin,
      zoneRadiusMetres: zone.radiusMetres,
    });
    for (const tile of tiles) {
      const c = this.tileCache.get(tile.key);
      if (c && (now - c.fetchedAt) >= this.staleAfterMs && !this.inFlight.has(tile.key)) {
        const p = this._enqueueTile(tile).then((recs) => {
          onUpdate?.(this.getCachedInZone(zone), tile.key);
          return recs;
        });
        this.inFlight.set(tile.key, p);
      }
    }
    return this.getCachedInZone(zone);
  }

  async loadAround(cameraCoords, radiusMetres, zone, { onUpdate } = {}) {
    if (!zone || zone.origin.demo) return [];
    const tiles = tilesIntersectingRadius(cameraCoords, radiusMetres, {
      tileSizeDeg: this.tileSizeDeg,
      zoneOrigin: zone.origin,
      zoneRadiusMetres: zone.radiusMetres,
    });

    const now = this.nowFn();
    const needed = [];
    for (const tile of tiles) {
      const cached = this.tileCache.get(tile.key);
      if (cached && cached.expiresAt > now) continue;
      if (this.inFlight.has(tile.key)) {
        needed.push(this.inFlight.get(tile.key));
        continue;
      }
      const p = this._enqueueTile(tile).then((recs) => {
        onUpdate?.(this.getCachedInZone(zone), tile.key);
        return recs;
      });
      this.inFlight.set(tile.key, p);
      needed.push(p);
    }

    if (needed.length) {
      await Promise.allSettled(needed);
    }
    return this.getCachedInZone(zone);
  }

  _enqueueTile(tile) {
    return new Promise((resolve) => {
      this.queue.push({ tile, resolve });
      this._pump();
    });
  }

  _pump() {
    if (this.activeCount >= this.maxConcurrentRequests || !this.queue.length) return;
    const now = this.nowFn();
    if (now < this.backoffUntil) {
      globalThis.setTimeout?.(() => this._pump(), Math.max(50, this.backoffUntil - now));
      return;
    }
    const wait = this.minRequestIntervalMs - (now - this.lastRequestAt);
    if (wait > 0 && this.lastRequestAt > 0) {
      globalThis.setTimeout?.(() => this._pump(), wait);
      return;
    }

    const { tile, resolve } = this.queue.shift();
    this.activeCount += 1;
    this.lastRequestAt = this.nowFn();

    this._fetchTile(tile)
      .then((records) => {
        const ts = this.nowFn();
        this.tileCache.set(tile.key, {
          fetchedAt: ts,
          expiresAt: ts + this.cacheTtlMs,
          records,
        });
        resolve(records);
      })
      .catch(() => {
        this.backoffUntil = this.nowFn() + 3500;
        resolve([]);
      })
      .finally(() => {
        this.inFlight.delete(tile.key);
        this.activeCount -= 1;
        this._pump();
      });
  }

  /** Rotate smoothly across public Overpass mirrors to survive 406/429/5xx failures. */
  async _runOverpassWithMirrors(query) {
    const mirrors = this.overpassMirrors;
    for (let attempt = 0; attempt < mirrors.length; attempt += 1) {
      const idx = (this.mirrorIndex + attempt) % mirrors.length;
      const endpoint = mirrors[idx];
      const controller = new AbortController();
      const timer = globalThis.setTimeout?.(
        () => controller.abort(),
        CONFIG.places.requestTimeoutMs,
      );
      try {
        const res = await this.fetchFn(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
          body: `data=${encodeURIComponent(query)}`,
          signal: controller.signal,
        });
        if (timer) globalThis.clearTimeout?.(timer);
        if (res.status === 406 || res.status === 429 || res.status >= 500) {
          continue; // Try next healthy mirror!
        }
        if (!res.ok) return null;
        this.mirrorIndex = idx; // Remember working mirror for subsequent calls.
        return await res.json();
      } catch {
        if (timer) globalThis.clearTimeout?.(timer);
      }
    }
    this.backoffUntil = this.nowFn() + 6000;
    return null;
  }

  async _fetchTile(tile) {
    const bbox = `${tile.south},${tile.west},${tile.north},${tile.east}`;
    const query = [
      '[out:json][timeout:8];(',
      `way["building"](${bbox});`,
      `node["name"]["amenity"](${bbox});`,
      `node["name"]["shop"](${bbox});`,
      `node["name"]["tourism"](${bbox});`,
      `node["name"]["office"](${bbox});`,
      `node["name"]["healthcare"](${bbox});`,
      `node["name"]["craft"](${bbox});`,
      `node["name"]["historic"](${bbox});`,
      `way["name"]["amenity"](${bbox});`,
      `way["name"]["shop"](${bbox});`,
      `way["name"]["tourism"](${bbox});`,
      `way["name"]["office"](${bbox});`,
      `way["name"]["leisure"="stadium"](${bbox});`,
      `way["name"]["historic"](${bbox});`,
      `relation["name"]["amenity"](${bbox});`,
      `relation["name"]["tourism"](${bbox});`,
      `relation["name"]["office"](${bbox});`,
      `relation["name"]["leisure"="stadium"](${bbox});`,
      ');out tags center geom;',
    ].join('');

    const json = await this._runOverpassWithMirrors(query);
    return json ? parseAndAssociatePlaces(json) : [];
  }

  prune(force = false) {
    if (force) {
      this.tileCache.clear();
      this.overviewCache.clear();
      return;
    }
    const now = this.nowFn();
    for (const [k, v] of this.tileCache.entries()) {
      if (v.expiresAt <= now) this.tileCache.delete(k);
    }
    for (const [k, v] of this.overviewCache.entries()) {
      if (v.expiresAt <= now) this.overviewCache.delete(k);
    }
  }

  get cacheStats() {
    return {
      tiles: this.tileCache.size,
      overviews: this.overviewCache.size,
      inFlight: this.inFlight.size,
      queued: this.queue.length,
    };
  }

  getDiagnostics(zone = null) {
    const inZone = zone ? this.getCachedInZone(zone).length : 0;
    return {
      ...this.diagnostics,
      cachedInZone: inZone,
      tilesCached: this.tileCache.size,
      overviewsCached: this.overviewCache.size,
      activeMirror: this.overpassMirrors[this.mirrorIndex] ?? null,
    };
  }
}

const autocompleteCache = new Map();

function photonCountryMatches(resultCountry, wantedCountry) {
  if (!wantedCountry) return true;
  const rc = String(resultCountry ?? '').toLowerCase();
  const aliases = COUNTRY_ALIAS_MATCH[wantedCountry] ?? [wantedCountry];
  return aliases.some((a) => rc.includes(a));
}

export function rankSearchCandidates(items, parsed, biasCoords = null, userRegion = null) {
  const userCountryL = String(userRegion?.country ?? '').toLowerCase();
  const userCityL = String(userRegion?.city ?? '').toLowerCase();
  const localRef = (userRegion && Number.isFinite(userRegion.lat) && Number.isFinite(userRegion.lng))
    ? { lat: userRegion.lat, lng: userRegion.lng }
    : biasCoords;

  return items
    .map((item) => {
      let score = 0;
      const nameL = String(item.shortName ?? '').toLowerCase();
      const subL = String(item.subtitle ?? '').toLowerCase();
      const countryL = String(item.country ?? '').toLowerCase();
      const typeL = String(item.osmValue ?? '').toLowerCase();

      if (nameL === parsed.lower) score += 45;
      else if (nameL.includes(parsed.lower.split(/\s+/)[0] || '')) score += 18;

      if (parsed.country) {
        if (photonCountryMatches(countryL, parsed.country)) score += 65;
        else score -= 35;
      }

      if (parsed.explicitCity) {
        if (subL.includes(parsed.explicitCity) || nameL.includes(parsed.explicitCity)) score += 55;
        else score -= 25;
      }

      if (parsed.brandHint) {
        if (nameL.includes(parsed.brandHint)) score += 30;
        else score -= 22;
      }

      if (parsed.categoryHint) {
        if (typeL.includes(parsed.categoryHint) || nameL.includes(parsed.categoryHint)) score += 28;
        if (parsed.categoryHint === 'hotel' && (typeL === 'hotel' || typeL === 'guest_house' || nameL.includes('hotel'))) score += 22;
        if (parsed.categoryHint === 'stadium' && typeL === 'stadium') score += 30;
      }

      // Regional priority when user hasn't specified a distant country/city/landmark!
      if (parsed.shouldUseCameraBias) {
        if (userCountryL && countryL.includes(userCountryL)) score += 42;
        if (userCityL && subL.includes(userCityL)) score += 22;
        if (localRef && Number.isFinite(item.lat) && Number.isFinite(item.lng)) {
          const km = haversineMetres(localRef, item) / 1000;
          score += Math.max(0, 26 - Math.min(26, km * 0.4));
        }
      }

      if (['path', 'steps', 'footway', 'track'].includes(typeL)) score -= 12;

      return { ...item, rankScore: score, subtitle: item.subtitle || subL };
    })
    .sort((a, b) => b.rankScore - a.rankScore);
}

/**
 * Policy-compliant live autocomplete using Photon (komoot) + intelligent local query interpretation.
 */
export async function autocompleteDestinations(query, {
  biasCoords = null,
  userRegion = null,
  limit = 6,
  fetchFn = globalThis.fetch,
  signal,
  timeoutMs = 4500,
} = {}) {
  const clean = String(query ?? '').trim();
  if (clean.length < CONFIG.places.autocompleteMinChars) {
    return { results: [], groups: [], notice: null, source: 'none' };
  }

  const coordCheck = validateCoordinateQuery(clean);
  if (coordCheck.looksLikeCoord) {
    if (!coordCheck.valid) {
      return { results: [], groups: [], intent: 'invalid-coordinates', notice: coordCheck.error, source: 'validation' };
    }
    const { lat, lng } = coordCheck.coords;
    const item = {
      id: `coord-${lat.toFixed(4)}-${lng.toFixed(4)}`,
      name: `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
      shortName: `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
      subtitle: 'Direct coordinates (validated)',
      resultType: 'coordinates',
      lat,
      lng,
    };
    return {
      results: [item],
      groups: [{ id: 'coords', label: 'Coordinates', items: [item] }],
      intent: 'coordinates',
      notice: null,
      source: 'direct',
    };
  }

  const parsed = parseLocationQuery(clean);
  const lookupClean = parsed.lookupQuery || clean;
  const smart = interpretSmartQuery(lookupClean);
  const effectiveBias = (userRegion && Number.isFinite(userRegion.lat) && Number.isFinite(userRegion.lng))
    ? { lat: userRegion.lat, lng: userRegion.lng }
    : biasCoords;

  const cacheKey = `${parsed.lower}|${parsed.shouldUseCameraBias && effectiveBias ? `${effectiveBias.lat.toFixed(1)},${effectiveBias.lng.toFixed(1)}` : 'global'}|${userRegion?.country || ''}`;
  if (autocompleteCache.has(cacheKey)) {
    return autocompleteCache.get(cacheKey);
  }

  const deduped = [];
  const seen = new Set();

  for (const v of smart.virtualResults) {
    deduped.push(v);
    seen.add(`virt|${v.id}`);
  }

  // Run Photon lookups; also run region-scoped fallback query when user has region & query has no qualifier.
  const queriesToTry = [...smart.expandedQueries.slice(0, 2)];
  if (parsed.shouldUseCameraBias && userRegion?.country && !lookupClean.toLowerCase().includes(userRegion.country.toLowerCase())) {
    queriesToTry.push(`${lookupClean} ${userRegion.country}`);
  }

  let providerFailed = false;
  let lastError = null;

  for (const qText of queriesToTry.slice(0, 3)) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const url = new URL(CONFIG.places.photonUrl);
    const params = new URLSearchParams({
      q: qText,
      limit: String(Math.max(limit, 8)),
      lang: 'en',
    });
    if (parsed.shouldUseCameraBias && effectiveBias && Number.isFinite(effectiveBias.lat) && Number.isFinite(effectiveBias.lng)) {
      params.set('lat', String(effectiveBias.lat));
      params.set('lon', String(effectiveBias.lng));
    }
    url.search = params;

    try {
      const res = await fetchWithTimeout(fetchFn, url, { signal, timeoutMs });
      if (!res.ok) {
        providerFailed = true;
        lastError = `Provider returned HTTP ${res.status}`;
        continue;
      }
      const json = await res.json();
      const rawFeatures = Array.isArray(json?.features) ? json.features : [];
      for (const f of rawFeatures) {
        const coordsArr = f?.geometry?.coordinates;
        const p = f?.properties ?? {};
        if (!Array.isArray(coordsArr) || coordsArr.length < 2) continue;
        const lng = Number(coordsArr[0]);
        const lat = Number(coordsArr[1]);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

        const shortName = p.name || p.street || p.city || qText;
        const dedupeKey = `${shortName.toLowerCase()}|${(p.city || p.state || '').toLowerCase()}|${(p.country || '').toLowerCase()}`;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);

        const subtitleParts = [p.city, p.state, p.country].filter(Boolean);
        const isSchool = p.osm_value === 'school' || p.osm_value === 'university' || /school|college|university/i.test(shortName);
        deduped.push({
          id: `ph-${p.osm_type ?? 'n'}-${p.osm_id ?? `${lat.toFixed(4)}-${lng.toFixed(4)}`}`,
          name: p.city && !shortName.toLowerCase().includes(String(p.city).toLowerCase())
            ? `${shortName}, ${p.city}`
            : (p.country ? `${shortName}, ${p.country}` : shortName),
          shortName,
          subtitle: subtitleParts.join(', '),
          country: p.country ?? '',
          osmValue: p.osm_value ?? '',
          osmKey: p.osm_key ?? '',
          resultType: isSchool ? 'school' : undefined,
          isAbbreviationFallback: qText !== clean,
          lat,
          lng,
        });
      }
    } catch (err) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      providerFailed = true;
      lastError = err === 'timeout' || err?.name === 'AbortError'
        ? 'Search provider timed out.'
        : (err?.message || 'Search provider unavailable.');
    }
  }

  // If abbreviation matched (e.g. SPENA -> St Peter's Naalya) and geocoder did not return an exact verified coordinate,
  // expose an honest unverified abbreviation suggestion so user can trigger full search without faking coords!
  for (const abbr of smart.abbreviationMatches) {
    const alreadyMapped = deduped.some((d) => !d.isVirtual && fuzzySimilarity(d.shortName, abbr.fullName) >= 0.45);
    if (!alreadyMapped) {
      deduped.unshift({
        id: `abbr-${abbr.abbr}`,
        name: abbr.fullName,
        shortName: abbr.fullName,
        subtitle: `${abbr.displayHint} · Abbreviation match — verifying location`,
        resultType: abbr.category === 'school' ? 'school' : 'company',
        isVirtual: true,
        isAbbreviationHint: true,
        searchQuery: abbr.searchQueries[0],
      });
    }
  }

  const virtuals = deduped.filter((d) => d.isVirtual);
  const physicals = rankSearchCandidates(deduped.filter((d) => !d.isVirtual), parsed, effectiveBias, userRegion);
  const merged = [...virtuals, ...physicals].slice(0, Math.max(limit, virtuals.length + 5));

  let notice = null;
  if (smart.abbreviationMatches.length) {
    notice = `Interpreted "${clean}" as ${smart.abbreviationMatches[0].fullName}.`;
  } else if (parsed.country) {
    const inWantedCountry = physicals.filter((r) => photonCountryMatches(r.country, parsed.country));
    if (!inWantedCountry.length && physicals.length) {
      notice = parsed.brandHint
        ? `No verified ${titleCase(parsed.brandHint)} match found in ${titleCase(parsed.country)}. Showing closest international matches.`
        : `No exact match found in ${titleCase(parsed.country)}. Showing related results elsewhere.`;
    }
  } else if (providerFailed && !merged.length) {
    notice = `${lastError || 'Search service temporarily unavailable.'} Try again or enter coordinates.`;
  } else if (providerFailed && merged.length) {
    notice = 'Live map provider is slow right now — showing verified matches & known references.';
  }

  const intent = smart.intent !== 'place' ? smart.intent : classifySearchIntent(clean);
  const groups = groupSmartSearchResults(merged, clean);
  const out = {
    results: merged,
    groups,
    intent,
    notice,
    providerFailed,
    source: providerFailed ? (merged.length ? 'partial-fallback' : 'error') : 'photon',
  };
  if (!providerFailed) {
    autocompleteCache.set(cacheKey, out);
    if (autocompleteCache.size > 80) {
      const oldestKey = autocompleteCache.keys().next().value;
      autocompleteCache.delete(oldestKey);
    }
  }
  return out;
}

/**
 * Explicit-submit destination search (Photon primary, Nominatim fallback).
 * Supports direct "lat, lng" entry, international landmarks, regional boosting, and country qualifiers.
 */
export async function searchDestination(query, { biasCoords = null, userRegion = null, fetchFn = globalThis.fetch, signal } = {}) {
  const clean = String(query ?? '').trim();
  if (!clean) return [];

  const coords = parseLatLng(clean);
  if (coords) {
    return [{
      id: `coord-${coords.lat.toFixed(4)}-${coords.lng.toFixed(4)}`,
      name: `${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)}`,
      shortName: `${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)}`,
      subtitle: 'Direct coordinates',
      lat: coords.lat,
      lng: coords.lng,
    }];
  }

  // Try Photon first when using default fetch (fast, CORS *, respects country qualifiers & local region).
  let virtualFallback = [];
  if (fetchFn === globalThis.fetch) {
    try {
      const ph = await autocompleteDestinations(clean, { biasCoords, userRegion, limit: 6, fetchFn, signal });
      const physical = ph.results.filter((r) => !r.isVirtual && Number.isFinite(r.lat) && Number.isFinite(r.lng));
      if (physical.length) return ph.results;
      virtualFallback = ph.results.filter((r) => r.isVirtual);
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
    }
  }

  // Explicit-submit fallback to Nominatim with strict timeout (never hangs indefinitely!).
  const url = new URL(CONFIG.places.nominatimUrl);
  url.search = new URLSearchParams({
    format: 'jsonv2',
    limit: '6',
    q: clean,
    addressdetails: '1',
  });

  try {
    const res = await fetchWithTimeout(fetchFn, url, { signal, timeoutMs: 6500 });
    if (!res.ok) {
      if (virtualFallback.length) return virtualFallback;
      throw new Error(`Destination search returned ${res.status}. Try again or enter coordinates.`);
    }
    const items = await res.json();
    if (!Array.isArray(items)) return virtualFallback;

    const mapped = items
      .map((item) => {
        const lat = Number(item.lat);
        const lng = Number(item.lon);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
        const parts = String(item.display_name ?? '').split(',').map((s) => s.trim()).filter(Boolean);
        const shortName = item.name || parts[0] || clean;
        const subtitle = parts.slice(1, 4).join(', ');
        return {
          id: `nom-${item.place_id ?? `${lat.toFixed(4)}-${lng.toFixed(4)}`}`,
          name: item.name ? `${item.name}${parts[1] ? `, ${parts[1]}` : ''}` : (parts.slice(0, 2).join(', ') || clean),
          shortName,
          subtitle,
          country: item.address?.country ?? '',
          lat,
          lng,
        };
      })
      .filter(Boolean);
    return [...virtualFallback, ...mapped];
  } catch (err) {
    if (err?.name === 'AbortError' && signal?.aborted) throw err;
    if (virtualFallback.length) return virtualFallback;
    throw new Error('Destination search timed out or is temporarily unavailable. Try again or enter coordinates.');
  }
}

/** Rank Nearby Places inside the full exploration zone (institutions & landmarks prioritised). */
export function getSortedNearbyPlaces(places = [], referenceCoords = null, zone = null, categoryFilter = 'all') {
  const tierRank = { institution: 3, landmark: 2, commercial: 1 };
  return (places ?? [])
    .filter((p) => (!zone || zone.contains(p)))
    .filter((p) => {
      if (categoryFilter === 'all') return true;
      if (categoryFilter === 'institution') return p.tier === 'institution';
      if (categoryFilter === 'landmark') return p.tier === 'landmark';
      if (categoryFilter === 'hotel') return /hotel|guest house|hostel/i.test(p.category ?? '');
      if (categoryFilter === 'dining') return /restaurant|café|cafe|bakery|bar|pub|quick bite/i.test(p.category ?? '');
      if (categoryFilter === 'shopping') return /shopping|mall|department|supermarket|shop|market/i.test(p.category ?? '');
      if (categoryFilter === 'business') return p.tier === 'commercial';
      return true;
    })
    .map((p) => ({
      ...p,
      distanceMetres: referenceCoords ? Math.round(haversineMetres(referenceCoords, p)) : 0,
    }))
    .sort((a, b) => {
      const tDiff = (tierRank[b.tier] ?? 1) - (tierRank[a.tier] ?? 1);
      if (categoryFilter === 'all' && tDiff !== 0 && Math.abs(a.distanceMetres - b.distanceMetres) < 160) {
        return tDiff;
      }
      return a.distanceMetres - b.distanceMetres || (b.infoScore ?? 0) - (a.infoScore ?? 0);
    });
}
