import { TransitionMode, Viewer } from 'mapillary-js';
import {
  CONFIG,
  PREF_KEYS,
  resolveMapillaryToken,
  savePreference,
} from './config.js';
import { DEMO_START_ID, DemoProvider } from './demo-provider.js';
import { Game } from './game.js';
import { parseLatLng } from './geo.js';
import { classifyMapillaryError, findBestStartImage } from './imagery.js';

const $ = (s) => document.querySelector(s);

const els = {
  launch: $('#launch'),
  launchLocation: $('#launch-location'),
  launchCoords: $('#launch-coords'),
  launchProgress: $('#launch-progress'),
  launchStatus: $('#launch-status'),
  launchMessage: $('#launch-message'),
  launchError: $('#launch-error'),
  launchActions: $('#launch-actions'),
  btnRetry: $('#btn-retry'),
  btnDemo: $('#btn-demo'),
  btnTokenToggle: $('#btn-token-toggle'),
  tokenForm: $('#token-form'),
  tokenInput: $('#token-input'),
  btnTokenGo: $('#btn-token-go'),
  hud: $('#hud'),
  hudPlace: $('#hud-place'),
  hudHeading: $('#hud-heading'),
  hudDistance: $('#hud-distance'),
  hudFeedback: $('#hud-feedback'),
  drawerToggle: $('#drawer-toggle'),
  drawer: $('#drawer'),
  crowdToggle: $('#crowdToggle'),
  height: $('#height'),
  heightOut: $('#heightOut'),
  stats: $('#stats'),
  switchTs: $('#switch-ts'),
  switchDemo: $('#switch-demo'),
  jumpForm: $('#jump-form'),
  jumpInput: $('#jump-input'),
  stick: $('#stick'),
  stickPuck: $('#stick-puck'),
  dirUp: $('#dir-up'),
  dirDown: $('#dir-down'),
  dirLeft: $('#dir-left'),
  dirRight: $('#dir-right'),
};

let activeViewer = null;
let activeGame = null;
let feedbackTimer = 0;

function formatCoord(value, pos, neg) {
  const dir = value >= 0 ? pos : neg;
  return `${Math.abs(value).toFixed(4)}° ${dir}`;
}

function setFeedback(text) {
  if (feedbackTimer) {
    window.clearTimeout(feedbackTimer);
    feedbackTimer = 0;
  }
  if (!text) {
    els.hudFeedback.hidden = true;
    els.hudFeedback.textContent = '';
    return;
  }
  els.hudFeedback.textContent = text;
  els.hudFeedback.hidden = false;
  feedbackTimer = window.setTimeout(() => {
    els.hudFeedback.hidden = true;
  }, 3200);
}

function setDrawerOpen(open) {
  els.drawer.hidden = !open;
  els.drawerToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
}

function toggleDrawer() {
  setDrawerOpen(els.drawer.hidden);
}

function makeHudHandle() {
  return {
    heading: els.hudHeading,
    distance: els.hudDistance,
    height: els.height,
    heightOut: els.heightOut,
    crowdToggle: els.crowdToggle,
    stats: els.stats,
    stick: els.stick,
    stickPuck: els.stickPuck,
    dirUp: els.dirUp,
    dirDown: els.dirDown,
    dirLeft: els.dirLeft,
    dirRight: els.dirRight,
    setFeedback,
    toggleDrawer,
  };
}

function teardownSession() {
  setFeedback('');
  activeGame?.dispose();
  activeGame = null;
  try { activeViewer?.remove(); } catch {}
  activeViewer = null;
}

function showLaunchLoading(location, statusText) {
  els.hud.hidden = true;
  els.launch.hidden = false;
  els.launchLocation.textContent = location.name;
  els.launchCoords.textContent = `${formatCoord(location.lat, 'N', 'S')} · ${formatCoord(location.lng, 'E', 'W')}`;
  els.launchProgress.hidden = false;
  els.launchStatus.textContent = statusText;
  els.launchMessage.hidden = true;
  els.launchError.hidden = true;
  els.launchActions.hidden = true;
  els.tokenForm.hidden = true;
}

function showLaunchReadyNoToken() {
  const loc = CONFIG.defaultLocation;
  els.hud.hidden = true;
  els.launch.hidden = false;
  els.launchLocation.textContent = loc.name;
  els.launchCoords.textContent = `${formatCoord(loc.lat, 'N', 'S')} · ${formatCoord(loc.lng, 'E', 'W')}`;
  els.launchProgress.hidden = true;
  els.launchError.hidden = true;
  els.launchMessage.hidden = false;
  els.launchMessage.textContent =
    'Explore the demo street immediately, or connect a public Mapillary client token to walk real Times Square imagery.';
  els.launchActions.hidden = false;
  els.btnRetry.hidden = true;
  els.tokenForm.hidden = true;
}

function showLaunchError(message, { canRetry = true } = {}) {
  els.hud.hidden = true;
  els.launch.hidden = false;
  els.launchProgress.hidden = true;
  els.launchMessage.hidden = true;
  els.launchError.hidden = false;
  els.launchError.textContent = message;
  els.launchActions.hidden = false;
  els.btnRetry.hidden = !canRetry;
}

function enterGameUI(shortName) {
  els.hudPlace.textContent = shortName;
  els.launch.hidden = true;
  els.hud.hidden = false;
  setDrawerOpen(false);
}

function createRealViewer(token) {
  const viewer = new Viewer({
    accessToken: token,
    container: 'viewer',
    imageTiling: CONFIG.viewer.imageTiling,
    component: {
      cover: false,
      direction: true,
      sequence: true,
      cache: true,
    },
  });
  try {
    viewer.setTransitionMode(
      CONFIG.viewer.transitionMode === 'instant'
        ? TransitionMode.Instantaneous
        : TransitionMode.Default,
    );
  } catch {
    // Keep viewer defaults if transition mode call is unavailable.
  }
  return viewer;
}

async function startRealLocation(location, tokenOverride = '') {
  const token = (tokenOverride || resolveMapillaryToken(window.location.search)).trim();
  if (!token) {
    showLaunchReadyNoToken();
    return;
  }

  teardownSession();
  showLaunchLoading(location, 'Searching nearby 360° street views…');

  try {
    const match = await findBestStartImage(token, location, {
      onProgress: (msg) => { els.launchStatus.textContent = msg; },
    });

    els.launchStatus.textContent = match.isPano
      ? 'Loading 360° street view…'
      : 'Loading nearest street view…';

    const viewer = createRealViewer(token);
    activeViewer = viewer;
    const game = new Game(viewer, makeHudHandle(), {
      locationName: location.shortName ?? location.name,
      mode: 'mapillary',
    });
    activeGame = game;
    await game.start(match.id);

    enterGameUI(location.shortName ?? location.name);
    if (!match.isPano) {
      setFeedback('Using a flat photo here — no 360° panorama found nearby.');
    }
  } catch (error) {
    teardownSession();
    const classified = classifyMapillaryError(error);
    showLaunchError(classified.message, { canRetry: classified.code !== 'NO_TOKEN' });
  }
}

async function startDemoStreet() {
  teardownSession();
  showLaunchLoading(
    { name: 'Demo Avenue (Offline)', lat: 0, lng: 0 },
    'Building demo street…',
  );
  els.launchCoords.textContent = 'Procedural 360° street · No token required';

  try {
    const viewer = new Viewer({
      container: 'viewer',
      dataProvider: new DemoProvider(),
      component: { cover: false },
    });
    activeViewer = viewer;
    const game = new Game(viewer, makeHudHandle(), {
      locationName: 'Demo Street',
      mode: 'demo',
    });
    activeGame = game;
    await game.start(DEMO_START_ID);
    enterGameUI('Demo Street');
  } catch (error) {
    teardownSession();
    showLaunchError(error?.message ?? 'Could not start the demo street.', { canRetry: false });
  }
}

// --- Event wiring ---
els.drawerToggle.addEventListener('click', toggleDrawer);
els.btnDemo.addEventListener('click', () => startDemoStreet());
els.btnRetry.addEventListener('click', () => startRealLocation(CONFIG.defaultLocation));

els.btnTokenToggle.addEventListener('click', () => {
  els.tokenForm.hidden = !els.tokenForm.hidden;
  if (!els.tokenForm.hidden) {
    els.tokenInput.value = resolveMapillaryToken(window.location.search);
    els.tokenInput.focus();
  }
});

els.tokenForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const token = els.tokenInput.value.trim();
  if (!token) {
    els.launchError.hidden = false;
    els.launchError.textContent = 'Paste a valid public Mapillary client token (starts with MLY|).';
    els.tokenInput.focus();
    return;
  }
  savePreference(PREF_KEYS.mapillaryToken, token);
  startRealLocation(CONFIG.defaultLocation, token);
});

els.switchTs.addEventListener('click', () => {
  setDrawerOpen(false);
  const token = resolveMapillaryToken(window.location.search);
  if (!token) {
    showLaunchReadyNoToken();
    els.tokenForm.hidden = false;
    els.tokenInput.focus();
    return;
  }
  startRealLocation(CONFIG.defaultLocation, token);
});

els.switchDemo.addEventListener('click', () => {
  setDrawerOpen(false);
  startDemoStreet();
});

els.jumpForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const coords = parseLatLng(els.jumpInput.value);
  if (!coords) {
    setFeedback('Enter latitude, longitude (for example: 40.7574, -73.9856).');
    return;
  }
  const token = resolveMapillaryToken(window.location.search);
  if (!token) {
    setFeedback('Connect a Mapillary client token first to jump to real coordinates.');
    return;
  }
  setDrawerOpen(false);
  startRealLocation(
    {
      name: `${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)}`,
      shortName: `${formatCoord(coords.lat, 'N', 'S')}, ${formatCoord(coords.lng, 'E', 'W')}`,
      lat: coords.lat,
      lng: coords.lng,
    },
    token,
  );
});

// --- Automatic launch sequence ---
const initialToken = resolveMapillaryToken(window.location.search);
if (initialToken) {
  startRealLocation(CONFIG.defaultLocation, initialToken);
} else {
  showLaunchReadyNoToken();
}
