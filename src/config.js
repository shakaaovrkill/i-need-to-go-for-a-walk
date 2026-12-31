// Central configuration for I Need To Go For A Walk.
// Configure the PUBLIC Mapillary client token here once for all players.
// Never put a client secret in this file or anywhere in the repository.

export const CONFIG = {
  appName: 'I Need To Go For A Walk',

  // Paste your public Mapillary client token here (starts with "MLY|...").
  // Leave empty to launch with the guided start screen and demo street fallback.
  // Obtain a free public client token at: https://www.mapillary.com/dashboard/developers
  mapillaryToken: '',

  // Default starting location loaded automatically when a token is configured.
  defaultLocation: {
    id: 'times-square',
    name: 'Times Square, New York City',
    shortName: 'Times Square, NYC',
    lat: 40.757417,
    lng: -73.985611,
  },

  // Expandable list of curated starting locations for future location selection.
  locations: [
    {
      id: 'times-square',
      name: 'Times Square, New York City',
      shortName: 'Times Square, NYC',
      lat: 40.757417,
      lng: -73.985611,
    },
  ],

  // Expanding search radii (metres) used when looking for 360° connected imagery.
  searchRadiiMetres: [45, 95, 180, 320],
  searchResultLimit: 250,

  // Optional CC0 rigged GLB character (e.g. Quaternius Universal Base Characters).
  // Set to a local path such as 'assets/characters/player.glb' once added to the repo.
  // When null (or if loading fails), the built-in articulated procedural character is used.
  characterModelUrl: null,

  // MapillaryJS viewer tuning.
  viewer: {
    transitionMode: 'default', // 'default' uses smooth 3D transitions when supported
    imageTiling: true,
    cameraHeightDefault: 2.0,
    cameraHeightMin: 1.0,
    cameraHeightMax: 4.0,
  },

  // Player locomotion & camera framing tuning.
  player: {
    distanceAhead: 5.0, // target metres in front of the camera
    catchUpLag: 2.2, // metres behind target right after a step, so the walk animation plays
    walkSpeed: 2.1, // m/s
    turnSpeedDeg: 260, // deg/s for smooth orientation interpolation
  },

  // NPC crowd tuning.
  npc: {
    maxCount: 10,
    radius: 45,
    sidewalkInner: 4.0, // metres from street centre line
    sidewalkOuter: 7.0,
    fadeInDist: 4.0, // fade smoothly near spawn/despawn boundary
    cameraFadeNear: 2.0, // fade out if right in front of the lens
    cameraFadeFar: 3.4,
    horizonFadeStart: 30, // blend softly into distant street photography
  },

  // Reserved hooks for upcoming features (not yet active in UI).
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
  crowdOn: 'crowdOn',
  hudOpen: 'hudOpen',
  mapillaryToken: 'mapillaryToken',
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
 * Priority: central CONFIG.mapillaryToken -> URL ?token=... -> saved localStorage override.
 */
export function resolveMapillaryToken(searchString = '') {
  const configured = (CONFIG.mapillaryToken ?? '').trim();
  if (configured) return configured;

  if (searchString) {
    try {
      const params = new URLSearchParams(searchString);
      const fromUrl = params.get('token')?.trim();
      if (fromUrl) return fromUrl;
    } catch {
      // Ignore malformed query string.
    }
  }

  return (loadPreference(PREF_KEYS.mapillaryToken, '') ?? '').trim();
}
