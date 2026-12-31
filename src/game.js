// Core companion exploration loop.
// Combines:
//   - Single articulated human companion (no NPC system)
//   - Frame-rate independent WalkerPhysics (zero foot sliding)
//   - Autonomous WalkerAI state machine
//   - Subtle CinematicIntro choreography (skippable / yields to drag)
//   - Major-intersection detection (OpenStreetMap Overpass + Mapillary spatial fallback)
//   - Optional subtle pedestrian avoidance using real Mapillary image detections
//   - Lightweight event bus for future audio, missions, and weather modules
import { CinematicIntro } from './cinematic.js';
import { createCompanionCharacter } from './character.js';
import { CONFIG, PREF_KEYS, loadPreference, savePreference } from './config.js';
import { axes, bearingBetween, damp, normDeg, toMetres } from './geo.js';
import { NavigationController } from './navigation.js';
import { evaluatePedestrianAvoidance, fetchPedestriansForImage } from './pedestrians.js';
import { WalkerPhysics } from './physics.js';
import { QualityGovernor } from './quality.js';
import { evaluateIntersectionPrompt, fetchMajorIntersections } from './roads.js';
import { WalkerAI, WalkerState } from './walker-ai.js';
import { WorldLayer } from './world-layer.js';

export class Game {
  constructor(viewer, hud, { locationName = 'Demo Street', mode = 'demo', token = '' } = {}) {
    this.viewer = viewer;
    this.hud = hud;
    this.locationName = locationName;
    this.mode = mode;
    this.token = token;

    this.targetCameraHeight = Number(
      loadPreference(PREF_KEYS.cameraHeight, CONFIG.viewer.cameraHeightDefault),
    ) || CONFIG.viewer.cameraHeightDefault;
    this.cameraHeight = this.targetCameraHeight;
    this.pedestrianAwareness = loadPreference(PREF_KEYS.pedestrianAwareness, 'true') !== 'false';

    this.governor = new QualityGovernor();
    this.physics = new WalkerPhysics({
      maxSpeed: CONFIG.walker.cruiseSpeed,
      accel: CONFIG.walker.accel,
      decel: CONFIG.walker.decel,
      turnRateDeg: CONFIG.walker.turnRateDeg,
      strideLength: CONFIG.walker.strideLength,
      maxLateralOffset: CONFIG.walker.maxLateralOffset,
    });

    this.ai = new WalkerAI({
      onStateChange: ({ next, intersection }) => this.onAIStateChange(next, intersection),
    });

    this.origin = null;
    this.currentCoords = null;
    this.currentImageId = null;
    this.cameraPos = { x: 0, y: 0 };
    this.travelHeading = 0;
    this.imageAltitude = 0;
    this.isPano = true;
    this.intersections = [];
    this.askedJunctionIds = new Set();
    this.lastPromptDistance = -999;
    this.detectedPedestrians = [];
    this.lastPedestrianState = 'none';
    this.statsTimer = 0;
    this.endReached = false;
    this.listeners = new Map();
    this._cleanups = [];
  }

  on(event, fn) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event).add(fn);
    return () => this.listeners.get(event)?.delete(fn);
  }

  emit(event, payload) {
    this.listeners.get(event)?.forEach((fn) => {
      try { fn(payload); } catch (err) { console.error(`[game] listener error (${event}):`, err); }
    });
  }

  async start(imageId) {
    const image = await this.viewer.moveTo(imageId);
    this.origin = { lng: image.lngLat.lng, lat: image.lngLat.lat };
    this.currentCoords = { lng: image.lngLat.lng, lat: image.lngLat.lat };
    this.currentImageId = image.id;
    this.cameraPos = { x: 0, y: 0 };
    this.travelHeading = normDeg(image.compassAngle ?? 0);
    this.imageAltitude = Number.isFinite(image.computedAltitude) ? image.computedAltitude : 0;
    this.isPano = image.cameraType === 'spherical';

    const companion = await createCompanionCharacter();
    this.layer = new WorldLayer({
      origin: this.origin,
      companion,
      onTick: (dt) => this.tick(dt),
    });

    // Position companion naturally near the camera's side so he walks into frame during the intro.
    const { fx, fy, rx, ry } = axes(this.travelHeading);
    const introStartX = fx * 2.1 + rx * 0.75;
    const introStartY = fy * 2.1 + ry * 0.75;
    const goalX = fx * CONFIG.walker.followDistance;
    const goalY = fy * CONFIG.walker.followDistance;

    this.physics.setPose(introStartX, introStartY, this.travelHeading);
    this.physics.setGoal(goalX, goalY);
    this.syncPoseToLayer();

    this.viewer.addCustomRenderer(this.layer);

    this.nav = new NavigationController(this.viewer);
    this.onImageHandler = (e) => this.onImage(e.image);
    this.viewer.on('image', this.onImageHandler);

    this.cinematic = new CinematicIntro(this.viewer, {
      durationSec: CONFIG.walker.introDurationSec,
      onComplete: () => this.hud.onIntroEnd?.(),
    });

    this.bindSettings();
    this.hud.onIntroStart?.();
    this.cinematic.start();
    this.ai.startWalk();

    // Load road hierarchy & real pedestrian detections asynchronously (never blocks startup).
    if (this.mode === 'mapillary') {
      this.refreshRoadData(this.currentCoords);
      this.refreshPedestrians(image);
    }

    this.updateReadouts(this.governor.level);
    this.emit('ready', { image, mode: this.mode, locationName: this.locationName });
  }

  async refreshRoadData(coords) {
    const found = await fetchMajorIntersections(coords);
    if (found.length) this.intersections = found;
  }

  async refreshPedestrians(image) {
    if (this.mode !== 'mapillary' || !this.pedestrianAwareness || !this.governor.settings.pedestrianDetection) {
      this.detectedPedestrians = [];
      return;
    }
    const list = await fetchPedestriansForImage(this.token, image.id, {
      compassAngle: image.compassAngle ?? this.travelHeading,
      isPano: image.cameraType === 'spherical',
    });
    if (this.currentImageId === image.id) {
      this.detectedPedestrians = list;
    }
  }

  onImage(image) {
    if (!image?.lngLat) return;
    const here = toMetres(this.origin, image.lngLat);
    const delta = Math.hypot(here.x - this.cameraPos.x, here.y - this.cameraPos.y);
    if (delta > 0.6) {
      this.travelHeading = bearingBetween(this.cameraPos, here);
    }
    this.cameraPos = here;
    this.currentCoords = { lng: image.lngLat.lng, lat: image.lngLat.lat };
    this.currentImageId = image.id;
    this.imageAltitude = Number.isFinite(image.computedAltitude) ? image.computedAltitude : this.imageAltitude;
    this.isPano = image.cameraType === 'spherical';

    // Set next comfortable walking target ahead of the newly arrived camera position.
    const { fx, fy } = axes(this.travelHeading);
    this.physics.setGoal(
      here.x + fx * CONFIG.walker.followDistance,
      here.y + fy * CONFIG.walker.followDistance,
    );

    if (this.mode === 'mapillary') {
      this.refreshRoadData(this.currentCoords);
      this.refreshPedestrians(image);
      this.checkMajorIntersection();
    }

    this.emit('image', { image, distanceWalked: this.physics.distanceTravelled });
  }

  checkMajorIntersection() {
    if (!this.nav || this.ai.paused) return;
    if (this.ai.state === WalkerState.WaitingForDirection || this.ai.state === WalkerState.Turning) return;

    const options = this.nav.getRouteOptions(this.travelHeading);
    const check = evaluateIntersectionPrompt({
      coords: this.currentCoords,
      intersections: this.intersections,
      navOptions: options,
      askedIds: this.askedJunctionIds,
      distanceWalked: this.physics.distanceTravelled,
      lastPromptDistance: this.lastPromptDistance,
    });

    if (check.ask) {
      this.askedJunctionIds.add(check.id);
      this.lastPromptDistance = this.physics.distanceTravelled;
      this.ai.approachIntersection({
        id: check.id,
        label: check.label,
        source: check.source,
        options,
      });
    }
  }

  onAIStateChange(next, intersection) {
    this.hud.onStateChange?.(next, intersection);
    if (next === WalkerState.WaitingForDirection && intersection?.options?.length >= 2) {
      this.hud.showRoutePrompt?.(intersection);
    } else if (next === WalkerState.Turning || next === WalkerState.Walking || next === WalkerState.WalkingAgain) {
      this.hud.hideRoutePrompt?.();
    }
    this.emit('state', { state: next, intersection });
  }

  async chooseDirection(option) {
    if (!option || !this.nav) return;
    this.hud.hideRoutePrompt?.();
    this.ai.chooseDirection(option);
    // Perform the real Mapillary move when Turning completes (also store pending direction).
    this.pendingMoveDir = option.direction;
    if (Number.isFinite(option.bearing)) {
      this.travelHeading = option.bearing;
      this.physics.setTargetHeading(option.bearing);
    }
  }

  togglePause() {
    if (this.ai.paused) {
      this.ai.resume();
    } else {
      this.ai.pause();
    }
    return this.ai.paused;
  }

  skipIntro() {
    this.cinematic?.cancel();
  }

  recenter() {
    this.cinematic?.recenter();
  }

  tick(dt) {
    this.cinematic?.update(dt);

    // Evaluate real pedestrian avoidance when enabled and allowed by adaptive quality.
    const quality = this.governor.settings;
    const avoidance = (this.pedestrianAwareness && quality.pedestrianDetection && this.detectedPedestrians.length)
      ? evaluatePedestrianAvoidance(this.detectedPedestrians, this.physics.heading, this.ai.avoidSide)
      : null;

    const aiOut = this.ai.update(dt, {
      stepIntervalSec: CONFIG.walker.stepIntervalSec,
      avoidance,
      isStepBusy: Boolean(this.nav?.busy),
      allowLookAround: quality.lookAround,
    });

    // When waiting at a major junction, turn gently back toward the player's viewing position.
    if (aiOut.turnToCamera) {
      const toCam = bearingBetween(this.physics, this.cameraPos);
      this.physics.setTargetHeading(toCam);
    } else if (Number.isFinite(aiOut.chosenHeading)) {
      this.physics.setTargetHeading(aiOut.chosenHeading);
    }

    this.physics.setDesiredSpeedFactor(aiOut.speedFactor);
    this.physics.setLateralOffset(aiOut.lateralOffset);
    this.physics.step(dt);

    // Advance along the real Mapillary street sequence when AI decides to take the next relaxed step.
    if (aiOut.wantsStep && !this.nav?.busy && !this.endReached) {
      this.performAutonomousStep();
    }

    // Smooth camera height damping.
    this.cameraHeight = damp(this.cameraHeight, this.targetCameraHeight, 9, dt);
    this.layer.groundAltitude = this.imageAltitude - this.cameraHeight;
    this.layer.setShadowMode(quality.shadows === 'layered');
    this.syncPoseToLayer(aiOut.gesture);

    // Periodic UI readouts & adaptive quality check.
    const level = this.governor.frame(dt * 1000);
    this.statsTimer += dt;
    if (this.statsTimer >= 0.45) {
      this.statsTimer = 0;
      this.updateReadouts(level);
    }
  }

  async performAutonomousStep() {
    if (!this.nav) return;
    let dir = this.pendingMoveDir ?? null;
    this.pendingMoveDir = null;
    if (dir === null) {
      dir = await this.nav.pickContinuationDirection(this.travelHeading);
    }
    if (dir === null) {
      this.endReached = true;
      this.ai.pause();
      this.hud.setFeedback?.('Reached the end of this street sequence.');
      return;
    }

    const res = await this.nav.move(dir);
    if (!res.moved && res.reason === 'end') {
      this.endReached = true;
      this.ai.pause();
      this.hud.setFeedback?.('Reached the end of this street sequence — try switching direction.');
    } else if (res.moved) {
      this.endReached = false;
      this.emit('step', { direction: dir, image: res.image });
    }
  }

  syncPoseToLayer(gesture = null) {
    this.layer.pose.x = this.physics.x;
    this.layer.pose.y = this.physics.y;
    this.layer.pose.z = this.physics.z;
    this.layer.pose.heading = this.physics.heading;
    this.layer.pose.walkWeight = this.physics.walkWeight;
    this.layer.pose.stridePhase = this.physics.stridePhase;
    this.layer.pose.gesture = gesture;
    this.layer.pose.turnBank = this.physics.angularVelocity;
    this.layer.pose.visible = true;
  }

  compassLabel(deg) {
    const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
    const idx = Math.round(normDeg(deg) / 45) % 8;
    return `${dirs[idx]} · ${String(Math.round(normDeg(deg))).padStart(3, '0')}°`;
  }

  updateReadouts(level) {
    if (this.hud.heading) this.hud.heading.textContent = this.compassLabel(this.physics.heading);
    if (this.hud.distance) this.hud.distance.textContent = `${Math.round(this.physics.distanceTravelled)} m`;
    if (this.hud.stateLabel) this.hud.stateLabel.textContent = this.ai.state;
    if (this.hud.stats) {
      const modeLabel = this.mode === 'mapillary' ? (this.isPano ? '360°' : 'Flat') : 'Demo';
      const qName = this.governor.settings.name;
      this.hud.stats.textContent =
        `${Math.round(this.governor.fps)} fps · ${qName} · ${modeLabel}`;
    }
    this.emit('quality', { level, fps: this.governor.fps });
  }

  bindSettings() {
    const { height, heightOut, pedToggle } = this.hud;
    const on = (el, type, fn) => {
      if (!el) return;
      el.addEventListener(type, fn);
      this._cleanups.push(() => el.removeEventListener(type, fn));
    };

    if (height) {
      height.min = String(CONFIG.viewer.cameraHeightMin);
      height.max = String(CONFIG.viewer.cameraHeightMax);
      height.value = String(this.targetCameraHeight);
      if (heightOut) heightOut.textContent = `${this.targetCameraHeight.toFixed(1)} m`;
      on(height, 'input', () => {
        this.targetCameraHeight = Number(height.value);
        if (heightOut) heightOut.textContent = `${this.targetCameraHeight.toFixed(1)} m`;
        savePreference(PREF_KEYS.cameraHeight, this.targetCameraHeight);
      });
    }

    if (pedToggle) {
      pedToggle.checked = this.pedestrianAwareness;
      on(pedToggle, 'change', () => {
        this.pedestrianAwareness = pedToggle.checked;
        savePreference(PREF_KEYS.pedestrianAwareness, this.pedestrianAwareness);
        if (!this.pedestrianAwareness) this.detectedPedestrians = [];
      });
    }
  }

  dispose() {
    this._cleanups.forEach((fn) => fn());
    this._cleanups = [];
    this.cinematic?.dispose();
    this.nav?.dispose();
    try {
      if (this.onImageHandler) this.viewer.off('image', this.onImageHandler);
    } catch {
      // Viewer already removed.
    }
    this.listeners.clear();
  }
}
