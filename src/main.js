import { TransitionMode, Viewer } from 'mapillary-js';
import { CONFIG, resolveMapillaryToken } from './config.js';
import { DEMO_START_ID, DemoProvider } from './demo-provider.js';
import { Game } from './game.js';
import { parseLatLng } from './geo.js';
import { classifyMapillaryError, findBestStartImage } from './imagery.js';
import { StartupController } from './startup.js';

const $ = (s) => document.querySelector(s);

const els = {
  viewer: $('#viewer'),
  launch: $('#launch'),
  launchLocation: $('#launch-location'),
  launchCoords: $('#launch-coords'),
  launchProgress: $('#launch-progress'),
  launchStatus: $('#launch-status'),
  launchError: $('#launch-error'),
  launchActions: $('#launch-actions'),
  btnRetry: $('#btn-retry'),
  btnDemo: $('#btn-demo'),
  hud: $('#hud'),
  hudPlace: $('#hud-place'),
  hudMode: $('#hud-mode'),
  hudHeading: $('#hud-heading'),
  hudDistance: $('#hud-distance'),
  hudFeedback: $('#hud-feedback'),
  btnSkipIntro: $('#btn-skip-intro'),
  routePrompt: $('#route-prompt'),
  routeStreet: $('#route-street'),
  routeOptions: $('#route-options'),
  btnPause: $('#btn-pause'),
  btnRecenter: $('#btn-recenter'),
  drawerToggle: $('#drawer-toggle'),
  drawer: $('#drawer'),
  pedToggle: $('#pedToggle'),
  height: $('#height'),
  heightOut: $('#heightOut'),
  stats: $('#stats'),
  switchTs: $('#switch-ts'),
  switchDemo: $('#switch-demo'),
  jumpForm: $('#jump-form'),
  jumpInput: $('#jump-input'),
};

let activeViewer = null;
let activeGame = null;
let lastLocation = CONFIG.defaultLocation;
let feedbackTimer = 0;

function formatCoord(value, pos, neg) {
  return `${Math.abs(value).toFixed(4)}° ${value >= 0 ? pos : neg}`;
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
  }, 3800);
}

function setDrawerOpen(open) {
  els.drawer.hidden = !open;
  els.drawerToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
}

function hideRoutePrompt() {
  els.routePrompt.hidden = true;
  els.routeOptions.replaceChildren();
}

function showRoutePrompt(intersection) {
  if (!intersection?.options?.length) return;
  els.routeStreet.textContent = intersection.label || '';
  els.routeStreet.hidden = !intersection.label;
  els.routeOptions.replaceChildren();

  for (const opt of intersection.options) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'route-btn';
    btn.textContent = opt.label;
    btn.addEventListener('click', () => {
      activeGame?.chooseDirection(opt);
    });
    els.routeOptions.appendChild(btn);
  }
  els.routePrompt.hidden = false;
}

function updatePauseButton(paused) {
  els.btnPause.textContent = paused ? 'Resume' : 'Pause';
  els.btnPause.setAttribute('aria-pressed', paused ? 'true' : 'false');
}

function makeHudHandle() {
  return {
    heading: els.hudHeading,
    distance: els.hudDistance,
    height: els.height,
    heightOut: els.heightOut,
    pedToggle: els.pedToggle,
    stats: els.stats,
    setFeedback,
    showRoutePrompt,
    hideRoutePrompt,
    onIntroStart: () => { els.btnSkipIntro.hidden = false; },
    onIntroEnd: () => { els.btnSkipIntro.hidden = true; },
    onStateChange: () => {
      if (activeGame) updatePauseButton(activeGame.ai.paused);
    },
  };
}

function teardownSession() {
  setFeedback('');
  hideRoutePrompt();
  els.btnSkipIntro.hidden = true;
  activeGame?.dispose();
  activeGame = null;
  try { activeViewer?.remove(); } catch {}
  activeViewer = null;
  // Ensure clean container for fresh MapillaryJS retries.
  els.viewer.replaceChildren();
}

function showLoadingScreen(location, statusText) {
  els.hud.hidden = true;
  els.launch.hidden = false;
  els.launchLocation.textContent = location.name;
  els.launchCoords.textContent = location.demo
    ? 'Offline procedural avenue · Not real-world photography'
    : `${formatCoord(location.lat, 'N', 'S')} · ${formatCoord(location.lng, 'E', 'W')}`;
  els.launchProgress.hidden = false;
  els.launchStatus.textContent = statusText;
  els.launchError.hidden = true;
  els.launchActions.hidden = true;
}

function showErrorScreen(message) {
  els.hud.hidden = true;
  els.launch.hidden = false;
  els.launchProgress.hidden = true;
  els.launchError.hidden = false;
  els.launchError.textContent = message;
  els.launchActions.hidden = false;
  els.btnRetry.disabled = false;
  els.btnDemo.disabled = false;
}

function enterExplorationUI(location, isDemo) {
  els.hudPlace.textContent = location.shortName ?? location.name;
  els.hudMode.textContent = isDemo ? 'Offline demo' : 'Live street';
  els.launch.hidden = true;
  els.hud.hidden = false;
  setDrawerOpen(false);
  updatePauseButton(false);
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
    // Keep default transition mode if unavailable.
  }
  return viewer;
}

const startup = new StartupController({
  onTeardown: teardownSession,
  onLoading: (location) => showLoadingScreen(
    location,
    location.demo ? 'Preparing demo avenue…' : `Finding a clear view of ${location.shortName ?? location.name}…`,
  ),
  onStart: ({ isDemo }, location) => enterExplorationUI(location, isDemo),
  onError: (error) => {
    const classified = classifyMapillaryError(error);
    showErrorScreen(classified.message);
  },
});

function startRealLocation(location, { isRetry = false } = {}) {
  lastLocation = location;
  const token = resolveMapillaryToken(window.location.search);
  const run = isRetry ? startup.retry.bind(startup) : startup.run.bind(startup);

  return run(location, async ({ isStale }) => {
    const match = await findBestStartImage(token, location, {
      onProgress: (msg) => {
        if (!isStale()) els.launchStatus.textContent = msg;
      },
    });
    if (isStale()) return { isDemo: false };

    els.launchStatus.textContent = match.isPano
      ? 'Opening 360° street view…'
      : 'Opening street view…';

    const viewer = createRealViewer(token);
    activeViewer = viewer;

    const game = new Game(viewer, makeHudHandle(), {
      locationName: location.shortName ?? location.name,
      mode: 'mapillary',
      token,
    });
    activeGame = game;
    await game.start(match.id);
    return { isDemo: false, match };
  });
}

function startDemoStreet() {
  const demoLoc = { name: 'Demo Avenue', shortName: 'Demo Avenue', lat: 0, lng: 0, demo: true };
  return startup.retry(demoLoc, async ({ isStale }) => {
    if (isStale()) return { isDemo: true };
    const viewer = new Viewer({
      container: 'viewer',
      dataProvider: new DemoProvider(),
      component: { cover: false },
    });
    activeViewer = viewer;
    const game = new Game(viewer, makeHudHandle(), {
      locationName: 'Demo Avenue',
      mode: 'demo',
    });
    activeGame = game;
    await game.start(DEMO_START_ID);
    return { isDemo: true };
  });
}

// --- UI wiring ---
els.drawerToggle.addEventListener('click', () => setDrawerOpen(els.drawer.hidden));
els.btnRetry.addEventListener('click', () => {
  els.btnRetry.disabled = true;
  startRealLocation(lastLocation, { isRetry: true });
});
els.btnDemo.addEventListener('click', () => {
  els.btnDemo.disabled = true;
  startDemoStreet();
});
els.btnSkipIntro.addEventListener('click', () => activeGame?.skipIntro());
els.btnRecenter.addEventListener('click', () => activeGame?.recenter());
els.btnPause.addEventListener('click', () => {
  if (!activeGame) return;
  updatePauseButton(activeGame.togglePause());
});

els.switchTs.addEventListener('click', () => {
  setDrawerOpen(false);
  startRealLocation(CONFIG.defaultLocation, { isRetry: true });
});
els.switchDemo.addEventListener('click', () => {
  setDrawerOpen(false);
  startDemoStreet();
});

els.jumpForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const coords = parseLatLng(els.jumpInput.value);
  if (!coords) {
    setFeedback('Enter latitude, longitude (e.g. 40.7574, -73.9856).');
    return;
  }
  setDrawerOpen(false);
  startRealLocation({
    name: `${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)}`,
    shortName: `${formatCoord(coords.lat, 'N', 'S')}, ${formatCoord(coords.lng, 'E', 'W')}`,
    lat: coords.lat,
    lng: coords.lng,
  }, { isRetry: true });
});

window.addEventListener('keydown', (e) => {
  if (e.target?.tagName === 'INPUT' || e.target?.tagName === 'TEXTAREA') return;
  if (e.key === 'h' || e.key === 'H') {
    setDrawerOpen(els.drawer.hidden);
  } else if (e.code === 'Space' && !els.hud.hidden && activeGame) {
    e.preventDefault();
    updatePauseButton(activeGame.togglePause());
  }
});

// --- Automatic launch using the owner's configured public Mapillary token ---
startRealLocation(CONFIG.defaultLocation);
