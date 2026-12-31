// Central configuration for I Need To Go For A Walk.
// The public Mapillary client token below is intentionally configured once by the owner
// so visitors never need to create an account or paste a token.
// NEVER place a private client secret here or anywhere in the repository.

export const CONFIG = {
  appName: 'I Need To Go For A Walk',

  // Public Mapillary client token (verified live against graph.mapillary.com).
  // Visitors use this automatically; ?token=... may still override during testing.
  mapillaryToken: 'MLY|30243378765349029|efeae6e424458729d69c0b971ff1e01e',

  // Default starting location loaded automatically when the app opens.
  defaultLocation: {
    id: 'times-square',
    name: 'Times Square, New York City',
    shortName: 'Times Square, NYC',
    lat: 40.757417,
    lng: -73.985611,
  },

  // Expandable list of curated locations for future exploration.
  locations: [
    {
      id: 'times-square',
      name: 'Times Square, New York City',
      shortName: 'Times Square, NYC',
      lat: 40.757417,
      lng: -73.985611,
    },
  ],

  // Expanding search radii (metres) used when locating connected 360° street views.
  searchRadiiMetres: [55, 110, 190, 320],
  searchResultLimit: 250,

  // Optional CC0 rigged GLB character (e.g. Quaternius Universal Base Characters).
  // Set to a local path such as 'assets/characters/companion.glb' once added.
  // When null (or unreachable), the built-in articulated human companion is used.
  characterModelUrl: null,

  // MapillaryJS viewer configuration.
  viewer: {
    transitionMode: 'default', // uses native 3D transitions when supported
    imageTiling: true,
    cameraHeightDefault: 2.0,
    cameraHeightMin: 1.0,
    cameraHeightMax: 4.0,
  },

  // Companion physical movement & framing parameters (metres / seconds).
  walker: {
    heightMetres: 1.75,
    followDistance: 4.8, // comfortable companion distance ahead of the camera
    cruiseSpeed: 1.08, // relaxed human walking pace (0.9 - 1.2 m/s)
    minSpeed: 0.45,
    accel: 1.15, // m/s^2 smooth start
    decel: 1.55, // m/s^2 smooth stop
    turnRateDeg: 118, // deg/s natural human turning
    strideLength: 1.38, // metres per full 2-step gait cycle (prevents foot sliding)
    stepIntervalSec: 4.2, // relaxed cadence between photo steps while strolling
    maxLateralOffset: 1.25, // max gentle sidestep (metres) around a detected pedestrian
    introDurationSec: 4.2, // concise cinematic arrival sequence
  },

  // Road classification (OpenStreetMap Overpass API) for major-intersection prompts.
  roads: {
    enabled: true,
    overpassUrl: 'https://overpass-api.de/api/interpreter',
    queryRadiusMetres: 110,
    intersectionMatchMetres: 28,
    minMajorCooldownMetres: 26, // avoid re-asking repeatedly near the same junction
  },

  // Subtle pedestrian awareness via Mapillary image detections (human--person--*).
  pedestrians: {
    enabled: true,
    maxDistMetres: 9.0,
    closeDistMetres: 4.6,
    veryCloseDistMetres: 2.8,
    corridorHalfWidth: 1.35,
  },

  // Reserved hooks for future modules.
  features: {
    audio: false,
    missions: false,
    weather: false,
    dayNight: false,
    characterCustomiser: false,
    minimap: false,
  },
};

export const PREF_KEYS = {
  cameraHeight: 'cameraHeight',
  pedestrianAwareness: 'pedestrianAwareness',
  introEnabled: 'introEnabled',
  appearance: 'characterAppearance',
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
