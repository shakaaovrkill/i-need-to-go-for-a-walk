// Core bounded-zone panoramic exploration coordinator.
// Replaces the previous character/walking game loop completely:
//   - No character, no walking physics, no NPCs, no bottom arrows.
//   - Manages a circular ExplorationZone around the selected destination.
//   - Preloads and caches buildings & businesses incrementally by spatial tile.
//   - Runs progressive camera-based discovery and fires gentle notifications.
//   - Handles viewpoint transitions cleanly with a subtle crossfade hook.
import {
  CONFIG,
  EXPLORATION_SETTINGS,
  PREF_KEYS,
  loadPreference,
  savePreference,
} from './config.js';
import { DEMO_PLACES } from './demo-places.js';
import { DEMO_VIEWPOINTS } from './demo-provider.js';
import { fetchDetectionsForImage } from './detections.js';
import { evaluateDiscovery } from './discovery.js';
import { ExplorationZone } from './exploration-zone.js';
import { bearingBetweenLngLat, normDeg, shortestAngleDelta } from './geo.js';
import { evaluateViewpointArrival, fetchZoneViewpoints, findBestStartImage } from './imagery.js';
import { NavigationController } from './navigation.js';
import { PlacesRepository } from './places.js';
import { QualityGovernor } from './quality.js';

export class Explorer {
  constructor(viewer, {
    zone,
    mode = 'mapillary',
    token = '',
    placesRepo = new PlacesRepository(),
    onEvent = () => {},
  } = {}) {
    this.viewer = viewer;
    this.mode = mode;
    this.token = token;
    this.zone = zone;
    this.placesRepo = placesRepo;
    this.onEvent = onEvent;

    this.settings = {
      defaultRadius: EXPLORATION_SETTINGS.defaultRadius,
      allowedRadii: [...EXPLORATION_SETTINGS.allowedRadii],
      buildingDiscoveryRadius: Number(
        loadPreference(PREF_KEYS.discoveryRadius, EXPLORATION_SETTINGS.buildingDiscoveryRadius),
      ) || EXPLORATION_SETTINGS.buildingDiscoveryRadius,
      buildingPreloadRadius: EXPLORATION_SETTINGS.buildingPreloadRadius,
      automaticDiscovery: loadPreference(PREF_KEYS.automaticDiscovery, 'true') !== 'false',
      requireCameraVisibility: loadPreference(PREF_KEYS.requireCameraVisibility, 'true') !== 'false',
    };

    this.governor = new QualityGovernor();
    this.nav = new NavigationController(viewer, {
      onTransition: (phase) => this.onEvent('transition', { phase }),
    });

    this.currentImage = null;
    this.currentCoords = { lat: zone.origin.lat, lng: zone.origin.lng };
    this.cameraBearing = 0;
    this.cameraPitch = 0;
    this.isPano = true;

    this.allPlaces = [];
    this.zoneViewpoints = [];
    this.currentDetections = [];
    this.lastDiscovery = { visibleMarkers: [], activeCandidate: null, counts: { inZone: 0, inRange: 0, occluded: 0, discovered: 0 } };
    this.selectedPlaceId = null;
    this.loadingPlaces = false;

    this._raf = 0;
    this._lastFrameMs = 0;
    this._lastEvalKey = '';
    this._disposed = false;
    this._onImageBound = (e) => this._handleImage(e.image);
    this._onPovBound = () => this._scheduleEval();
  }

  async start(initialImageId) {
    const image = await this.viewer.moveTo(initialImageId);
    if (this._disposed) return;

    this.viewer.on('image', this._onImageBound);
    this.viewer.on('pov', this._onPovBound);

    if (this.mode === 'demo') {
      this.allPlaces = DEMO_PLACES.filter((p) => this.zone.contains(p));
      this.zoneViewpoints = DEMO_VIEWPOINTS.filter((vp) => this.zone.contains(vp));
    } else {
      this._refreshZoneViewpoints();
      this._loadZoneOverview();
    }

    await this._handleImage(image);
    // Aim camera directly toward the requested destination (e.g. Serena Hotel, Bank of Uganda)
    // instead of landing facing whatever direction the street-view car happened to point.
    if (this.mode === 'mapillary' && !this.zone.origin.demo) {
      await this.focusOnPlace(this.zone.origin);
      await this._syncCameraPov();
      this._lastEvalKey = '';
      this._evaluate();
    }

    this._startLoop();
    this.onEvent('ready', {
      image,
      mode: this.mode,
      zone: this.zone,
      settings: this.settings,
    });
  }

  async _handleImage(image) {
    if (!image?.lngLat || this._disposed) return;
    this.currentImage = image;
    this.currentCoords = { lat: image.lngLat.lat, lng: image.lngLat.lng };
    this.isPano = image.cameraType === 'spherical';

    // Update POV immediately so markers align on the arriving viewpoint.
    await this._syncCameraPov();
    this._emitEdgeStatus();
    this._lastEvalKey = '';
    this._evaluate();

    this.onEvent('viewpoint', {
      image,
      coords: this.currentCoords,
      isPano: this.isPano,
      distanceFromCenter: this.zone.distanceFromCenter(this.currentCoords),
      viewpoints: this.getVisibleViewpoints(),
    });

    if (this.mode === 'mapillary') {
      this._loadPlacesNearCamera();
      this._loadCurrentImageDetections(image.id);
    } else {
      this.currentDetections = [];
      this.allPlaces = DEMO_PLACES.filter((p) => this.zone.contains(p));
      this._lastEvalKey = '';
      this._evaluate();
      this.onEvent('placesUpdated', { places: this.allPlaces });
    }
  }

  async _loadCurrentImageDetections(imageId) {
    if (this.mode !== 'mapillary' || !this.token || !imageId || this._disposed) return;
    try {
      const dets = await fetchDetectionsForImage(this.token, imageId);
      if (this._disposed || this.currentImage?.id !== imageId) return;
      this.currentDetections = dets;
      this._lastEvalKey = '';
      this._evaluate();
    } catch {
      this.currentDetections = [];
    }
  }

  async _loadZoneOverview() {
    if (this.mode === 'demo' || this._disposed) return;
    try {
      const overview = await this.placesRepo.loadZoneOverview(this.zone);
      if (this._disposed) return;
      this.allPlaces = overview;
      this._lastEvalKey = '';
      this._evaluate();
      this.onEvent('placesUpdated', { places: this.allPlaces });
    } catch {
      // Keep tile cache results intact.
    }
  }

  async _refreshZoneViewpoints() {
    if (this.mode === 'demo') {
      this.zoneViewpoints = DEMO_VIEWPOINTS.filter((vp) => this.zone.contains(vp));
      this.onEvent('viewpoints', { viewpoints: this.getVisibleViewpoints() });
      return;
    }
    const found = await fetchZoneViewpoints(this.token, this.zone);
    if (this._disposed) return;
    const map = new Map(this.zoneViewpoints.map((v) => [v.id, v]));
    for (const vp of found) map.set(vp.id, vp);
    this.zoneViewpoints = [...map.values()].filter((vp) => this.zone.contains(vp));
    this.onEvent('viewpoints', { viewpoints: this.getVisibleViewpoints() });
  }

  getVisibleViewpoints() {
    return this.zoneViewpoints.filter((vp) => this.zone.contains(vp));
  }

  async _loadPlacesNearCamera() {
    if (this.mode === 'demo' || this._disposed) return;
    const preloadRadius = Math.round(
      this.settings.buildingPreloadRadius * this.governor.settings.preloadScale,
    );
    this.loadingPlaces = true;
    this.onEvent('placesLoading', { loading: true });
    try {
      const updated = await this.placesRepo.loadAround(
        this.currentCoords,
        preloadRadius,
        this.zone,
        {
          onUpdate: (cachedList) => {
            if (this._disposed) return;
            this.allPlaces = cachedList;
            this._lastEvalKey = '';
            this._evaluate();
            this.onEvent('placesUpdated', { places: this.allPlaces });
          },
        },
      );
      if (this._disposed) return;
      this.allPlaces = updated;
      // Quietly revalidate any stale tiles/overviews in the background without clearing valid data.
      this.placesRepo.revalidateIfStale(this.zone, this.currentCoords, preloadRadius, {
        onUpdate: (freshList) => {
          if (this._disposed) return;
          this.allPlaces = freshList;
          this._lastEvalKey = '';
          this._evaluate();
          this.onEvent('placesUpdated', { places: this.allPlaces });
        },
      });
      this._lastEvalKey = '';
      this._evaluate();
      this.onEvent('placesUpdated', { places: this.allPlaces });
    } finally {
      this.loadingPlaces = false;
      this.onEvent('placesLoading', {
        loading: false,
        cacheStats: this.placesRepo.cacheStats,
      });
    }
  }

  async _syncCameraPov() {
    try {
      const pov = await this.viewer.getPointOfView();
      if (Number.isFinite(pov?.bearing)) this.cameraBearing = normDeg(pov.bearing);
      if (Number.isFinite(pov?.tilt)) this.cameraPitch = pov.tilt;
    } catch {
      // Keep last known camera POV.
    }
  }

  _scheduleEval() {
    // Next RAF tick picks up the updated POV cleanly without flooding DOM mutations.
    this._povDirty = true;
  }

  _startLoop() {
    const tick = async (nowMs) => {
      if (this._disposed) return;
      const dt = this._lastFrameMs ? Math.min(250, nowMs - this._lastFrameMs) : 16;
      this._lastFrameMs = nowMs;
      this.governor.frame(dt);

      if (this._povDirty || nowMs - (this._lastPollMs ?? 0) > 120) {
        this._povDirty = false;
        this._lastPollMs = nowMs;
        await this._syncCameraPov();
        this._evaluate();
      }
      this._raf = window.requestAnimationFrame(tick);
    };
    this._raf = window.requestAnimationFrame(tick);
  }

  _evaluate() {
    const key = [
      this.currentCoords.lat.toFixed(5),
      this.currentCoords.lng.toFixed(5),
      Math.round(this.cameraBearing * 2),
      Math.round(this.cameraPitch * 2),
      this.zone.radiusMetres,
      this.settings.buildingDiscoveryRadius,
      this.settings.automaticDiscovery ? 1 : 0,
      this.settings.requireCameraVisibility ? 1 : 0,
      this.allPlaces.length,
      this.currentDetections.length,
      this.zone.dismissedIds.size,
      this.zone.discoveredIds.size,
      this.zone.notifiedIds.size,
      this.governor.settings.maxMarkers,
    ].join('|');

    if (key === this._lastEvalKey) return;
    this._lastEvalKey = key;

    const result = evaluateDiscovery({
      cameraCoords: this.currentCoords,
      cameraBearing: this.cameraBearing,
      cameraPitch: this.cameraPitch,
      imageCompass: this.currentImage?.compassAngle ?? 0,
      detections: this.currentDetections,
      zone: this.zone,
      places: this.allPlaces,
      settings: this.settings,
      maxMarkers: this.governor.settings.maxMarkers,
      requireVisibility: this.settings.requireCameraVisibility,
    });

    // If automatic discovery is enabled and the user looks at an un-notified establishment, mark notified & emit.
    let toastCandidate = null;
    if (this.settings.automaticDiscovery && result.activeCandidate && !this.selectedPlaceId) {
      toastCandidate = result.activeCandidate;
      this.zone.markNotified(toastCandidate.place.id);
    }

    this.lastDiscovery = result;
    this.onEvent('discovery', {
      ...result,
      toastCandidate,
      bearing: this.cameraBearing,
      pitch: this.cameraPitch,
      quality: this.governor.settings,
      fps: this.governor.fps,
      cacheStats: this.placesRepo.cacheStats,
    });
  }

  /** Capture exact camera snapshot for panoramic selection projection. */
  async getCameraSnapshot() {
    await this._syncCameraPov();
    let zoom = 0;
    try {
      zoom = await this.viewer.getZoom();
    } catch {
      zoom = 0;
    }
    return {
      imageId: this.currentImage?.id ?? null,
      imageCoords: this.currentCoords ? { ...this.currentCoords } : null,
      imageCompass: this.currentImage?.compassAngle ?? 0,
      isPano: this.isPano,
      cameraBearing: this.cameraBearing,
      cameraPitch: this.cameraPitch,
      zoom: Number.isFinite(zoom) ? zoom : 0,
    };
  }

  _emitEdgeStatus() {
    const shouldPrompt = this.zone.shouldPromptExpand(this.currentCoords);
    this.onEvent('edge', {
      approaching: this.zone.isApproachingEdge(this.currentCoords),
      shouldPrompt,
      distanceToEdge: this.zone.distanceToEdge(this.currentCoords),
      nextRadius: this.zone.nextLargerRadius(),
    });
  }

  /** User clicked a viewpoint dot or requested moving closer to a place. */
  async moveToViewpoint(imageId) {
    if (!imageId || imageId === this.currentImage?.id) return;
    const target = this.zoneViewpoints.find((vp) => vp.id === imageId);
    if (target && !this.zone.contains(target)) {
      this._emitEdgeStatus();
      return;
    }
    const res = await this.nav.moveToViewpoint(imageId);
    if (!res?.moved && res?.reason === 'timeout') {
      this.onEvent('viewpointError', {
        imageId,
        reason: 'timeout',
        message: 'That viewpoint timed out loading from Mapillary. Try an adjacent viewpoint.',
      });
    }
    return res;
  }

  /** Smoothly aim the panoramic camera toward a discoverable establishment (no teleporting). */
  async focusOnPlace(place) {
    if (!place) return;
    const placeBearing = bearingBetweenLngLat(this.currentCoords, place);
    const imageCompass = this.currentImage?.compassAngle ?? 0;
    const relFromCenter = shortestAngleDelta(imageCompass, placeBearing);
    const nextBasicX = ((0.5 + relFromCenter / 360) % 1 + 1) % 1;
    try {
      await this.viewer.setCenter([nextBasicX, 0.48]);
    } catch {
      // Ignore if viewer does not support setCenter on current image.
    }
  }

  /** Check whether the user is already at a good facing view of `place`. */
  getArrivalState(place) {
    return evaluateViewpointArrival(this.currentCoords, this.cameraBearing, place, {
      isPano: this.isPano,
    });
  }

  /** Move to the BEST available viewpoint facing `place` and aim the camera toward it. */
  async navigateToPlace(place) {
    if (!place || !this.zone.contains(place)) return { moved: false, reason: 'Outside zone' };
    const arrival = this.getArrivalState(place);
    if (arrival.state === 'at-view') {
      return { moved: false, state: 'at-view', reason: arrival.reason };
    }
    if (arrival.state === 'rotate-only') {
      await this.focusOnPlace(place);
      await this._syncCameraPov();
      this._lastEvalKey = '';
      this._evaluate();
      return { moved: false, rotated: true, state: 'rotate-only', reason: 'Turned camera to face this building.' };
    }

    let bestVp = this.nav.findNearestToTarget(this.zoneViewpoints, place, this.zone);
    let reason = bestVp ? `Moved to best cached viewpoint near ${place.name}.` : null;

    // If cached viewpoints aren't close enough or we're in live Mapillary mode, search live for the best view.
    if (this.mode === 'mapillary' && this.token && (!bestVp || bestVp.distance > 75)) {
      try {
        const liveBest = await findBestStartImage(this.token, place, { maxRadius: Math.min(260, this.zone.radiusMetres) });
        if (liveBest && this.zone.contains(liveBest)) {
          bestVp = liveBest;
          reason = liveBest.viewReason;
        }
      } catch {
        // Fall back gracefully to cached viewpoint if any.
      }
    }

    if (bestVp && bestVp.id !== this.currentImage?.id) {
      const moveRes = await this.nav.moveToViewpoint(bestVp.id);
      if (!moveRes?.moved && moveRes?.reason === 'timeout') {
        this.onEvent('viewpointError', {
          imageId: bestVp.id,
          reason: 'timeout',
          message: 'Moving closer timed out over the connection — keeping current viewpoint.',
        });
        return { moved: false, state: 'timeout', reason: 'Street imagery timed out while loading that viewpoint.' };
      }
    }
    await this.focusOnPlace(place);
    await this._syncCameraPov();
    this._lastEvalKey = '';
    this._evaluate();
    return {
      moved: Boolean(bestVp && bestVp.id !== this.currentImage?.id) || Boolean(bestVp),
      state: 'navigated',
      reason: reason || (bestVp ? `Moved near ${place.name}.` : 'No street viewpoint available closer to this building.'),
    };
  }

  selectPlace(place) {
    if (!place || !this.zone.contains(place)) return;
    this.selectedPlaceId = place.id;
    this.zone.markDiscovered(place.id);
    this.zone.markNotified(place.id);
    this.onEvent('selectPlace', { place });
    this._lastEvalKey = '';
    this._evaluate();
  }

  closePlacePopup() {
    this.selectedPlaceId = null;
    this.onEvent('selectPlace', { place: null });
    this._lastEvalKey = '';
    this._evaluate();
  }

  dismissPlace(id) {
    this.zone.dismiss(id);
    if (this.selectedPlaceId === id) {
      this.selectedPlaceId = null;
      this.onEvent('selectPlace', { place: null });
    }
    this._lastEvalKey = '';
    this._evaluate();
  }

  dismissEdgePrompt() {
    this.zone.dismissEdgePrompt();
    this._emitEdgeStatus();
  }

  /** Change the bounded exploration radius dynamically while preserving origin & cache. */
  async setExplorationRadius(newRadius) {
    const change = this.zone.setRadius(newRadius);
    if (!change.changed) return change;

    savePreference(PREF_KEYS.explorationRadius, change.radiusMetres);
    // Immediately reflect newly eligible cached records without re-downloading them.
    if (this.mode === 'demo') {
      this.allPlaces = DEMO_PLACES.filter((p) => this.zone.contains(p));
      this.zoneViewpoints = DEMO_VIEWPOINTS.filter((vp) => this.zone.contains(vp));
    } else {
      this.allPlaces = this.placesRepo.getCachedInZone(this.zone);
      this._refreshZoneViewpoints();
      this._loadPlacesNearCamera();
    }

    this._emitEdgeStatus();
    this._lastEvalKey = '';
    this._evaluate();
    this.onEvent('zoneChange', { zone: this.zone, change });
    return change;
  }

  async expandZoneToNextTier() {
    const next = this.zone.nextLargerRadius();
    if (!next) return { changed: false };
    return this.setExplorationRadius(next);
  }

  setDiscoveryRadius(metres) {
    const val = Math.max(30, Math.min(180, Number(metres) || EXPLORATION_SETTINGS.buildingDiscoveryRadius));
    this.settings.buildingDiscoveryRadius = val;
    savePreference(PREF_KEYS.discoveryRadius, val);
    this._lastEvalKey = '';
    this._evaluate();
  }

  setAutomaticDiscovery(enabled) {
    this.settings.automaticDiscovery = Boolean(enabled);
    savePreference(PREF_KEYS.automaticDiscovery, this.settings.automaticDiscovery);
    this._lastEvalKey = '';
    this._evaluate();
  }

  setRequireCameraVisibility(enabled) {
    this.settings.requireCameraVisibility = Boolean(enabled);
    savePreference(PREF_KEYS.requireCameraVisibility, this.settings.requireCameraVisibility);
    this._lastEvalKey = '';
    this._evaluate();
  }

  dispose() {
    this._disposed = true;
    if (this._raf) window.cancelAnimationFrame(this._raf);
    this.nav?.dispose();
    try {
      this.viewer.off('image', this._onImageBound);
      this.viewer.off('pov', this._onPovBound);
    } catch {
      // Viewer already removed.
    }
  }
}

export function createZoneForDestination(destination, radiusMetres) {
  const saved = Number(loadPreference(PREF_KEYS.explorationRadius, EXPLORATION_SETTINGS.defaultRadius));
  const r = Number.isFinite(radiusMetres) ? radiusMetres : (saved || EXPLORATION_SETTINGS.defaultRadius);
  return new ExplorationZone(destination, r);
}
