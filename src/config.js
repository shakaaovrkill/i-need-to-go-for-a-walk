// Central configuration for I Need To Go For A Walk.
// The public Mapillary client token below is intentionally configured once by the owner
// so visitors never need to create an account or paste a token.
// NEVER place a private client secret here or anywhere in the repository.

/**
 * Separated exploration-boundary vs local building-discovery settings.
 * - `defaultRadius` / `allowedRadii`: overall geographical boundary around the destination (metres).
 * - `buildingDiscoveryRadius`: how close the camera viewpoint must be to discover an establishment.
 * - `buildingPreloadRadius`: how far around the camera tiles are preloaded and cached ahead of time.
 */
export const EXPLORATION_SETTINGS = {
  defaultRadius: 500,

  allowedRadii: [
    250,
    500,
    1000,
    2000,
  ],

  buildingDiscoveryRadius: 75,

  buildingPreloadRadius: 200,

  automaticDiscovery: true,

  requireCameraVisibility: true,
};

export const CONFIG = {
  appName: 'I Need To Go For A Walk',

  // Public Mapillary client token (verified live against graph.mapillary.com).
  // Visitors use this automatically; ?token=... may still override during testing.
  mapillaryToken: 'MLY|30243378765349029|efeae6e424458729d69c0b971ff1e01e',

  // Default destination loaded automatically when the app opens.
  defaultLocation: {
    id: 'times-square',
    name: 'Times Square, New York City',
    shortName: 'Times Square, NYC',
    lat: 40.757417,
    lng: -73.985611,
  },

  // Quick curated destinations for effortless neighbourhood exploration.
  locations: [
    {
      id: 'times-square',
      name: 'Times Square, New York City',
      shortName: 'Times Square, NYC',
      lat: 40.757417,
      lng: -73.985611,
    },
    {
      id: 'serena-kampala',
      name: 'Serena Hotel, Kampala',
      shortName: 'Serena Hotel, Kampala',
      lat: 0.3192287,
      lng: 32.586366,
    },
    {
      id: 'bank-of-uganda',
      name: 'Bank of Uganda, Kampala',
      shortName: 'Bank of Uganda',
      lat: 0.31376,
      lng: 32.58094,
    },
  ],

  // Expanding search radii (metres) used when locating the best viewpoint facing a destination.
  searchRadiiMetres: [70, 140, 260, 460],
  searchResultLimit: 250,
  nearbyViewpointLimit: 180,

  // Best-viewpoint scoring preferences (facing target at a comfortable distance beats hugging a wall).
  viewpoint: {
    idealMinDistanceM: 14,
    idealMaxDistanceM: 65,
    maxPreferredDistanceM: 140,
  },

  // Contextual selection scanner modes & multi-scale OCR defaults.
  scanner: {
    defaultContextMode: 'expanded',
    contextModes: {
      focused: { label: 'Focused', expandFactor: 1.15, description: 'Tight selection with small margin' },
      expanded: { label: 'Expanded', expandFactor: 1.85, description: 'Inspects nearby related text & signage' },
      full: { label: 'Full context', expandFactor: 2.6, description: 'Broad surrounding area for campaigns & storefronts' },
    },
    ocrScales: [1.0, 1.75, 2.5],
    minReadableSharpness: 8,
  },

  // MapillaryJS viewer settings (no simulated walking; smooth viewpoint transitions).
  // Disable background CacheComponent speculative flooding so active viewpoints
  // and navigation tiles do not compete for sockets or hit 15s XHR timeouts on CDN edges.
  viewer: {
    transitionMode: 'default',
    imageTiling: true,
    crossfadeMs: 240,
    cacheComponent: false,
    moveRetryDelayMs: 350,
  },

  // Free public geographical APIs for destination search & building/business discovery.
  places: {
    // Photon (komoot) is explicitly built for live type-as-you-go OSM autocomplete (CORS *).
    photonUrl: 'https://photon.komoot.io/api/',
    // Nominatim is used ONLY as an explicit-submit fallback (never live autocomplete).
    nominatimUrl: 'https://nominatim.openstreetmap.org/search',
    // Multi-mirror Overpass pool avoids single-server 406/429 outages.
    overpassMirrors: [
      'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
      'https://overpass-api.de/api/interpreter',
      'https://overpass.kumi.systems/api/interpreter',
      'https://overpass.private.coffee/api/interpreter',
    ],
    overpassUrl: 'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
    tileSizeDeg: 0.0015, // ~167 m latitude tiles for incremental spatial loading
    cacheTtlMs: 30 * 60 * 1000, // 30 minutes
    minRequestIntervalMs: 850,
    maxConcurrentRequests: 2,
    requestTimeoutMs: 10000,
    buildingSnapMetres: 16,
    edgeWarningRatio: 0.18,
    edgeWarningMinMetres: 45,
    autocompleteDebounceMs: 280,
    autocompleteMinChars: 2,
  },

  // Free public research APIs (all CORS-enabled with origin=*).
  research: {
    wikidataApi: 'https://www.wikidata.org/w/api.php',
    wikipediaApi: 'https://en.wikipedia.org/w/api.php',
    minEntityMatchScore: 0.34, // discard unrelated generic results below threshold
  },

  // Progressive discovery camera matching parameters.
  discovery: {
    notifyHalfFovDeg: 46,
    markerHalfFovDeg: 68,
    maxVisibleMarkers: 8,
    horizontalFovDeg: 92,
    verticalFovDeg: 60,
  },
};

export const PREF_KEYS = {
  explorationRadius: 'explorationRadius',
  discoveryRadius: 'buildingDiscoveryRadius',
  automaticDiscovery: 'automaticDiscovery',
  requireCameraVisibility: 'requireCameraVisibility',
  contextMode: 'scannerContextMode',
};

/** Safely read a saved preference from localStorage (returns fallback in Node/private mode). */
export function loadPreference(key, fallback = null) {
  try {
    const raw = globalThis.localStorage?.getItem(key);
    return raw === null || raw === undefined ? fallback : raw;
  } catch {
    return fallback;
  }
}

/** Safely persist a preference to localStorage. */
export function savePreference(key, value) {
  try {
    globalThis.localStorage?.setItem(key, String(value));
  } catch {
    // Ignore storage errors (private browsing, quota exceeded, Node tests).
  }
}

/**
 * Resolve the public Mapillary client token.
 * Priority: optional URL ?token=... test override -> central CONFIG.mapillaryToken.
 * Visitors never need to enter a token.
 */
export function resolveMapillaryToken(searchString = '') {
  if (searchString) {
    try {
      const params = new URLSearchParams(searchString);
      const fromUrl = params.get('token')?.trim();
      if (fromUrl) return fromUrl;
    } catch {
      // Ignore malformed query string.
    }
  }
  return (CONFIG.mapillaryToken ?? '').trim();
}
