// Connects the MapillaryJS viewer, player character, NPC crowd, navigation controller,
// quality governor, and HUD. Exposes lightweight event hooks for future features
// (footsteps/audio, missions, weather, day/night tint, mini-map).
import { CONFIG, PREF_KEYS, loadPreference, savePreference } from './config.js';
import { createPlayerCharacter } from './character.js';
import { GameControls } from './controls.js';
import { axes, bearingBetween, damp, lerpAngle, normDeg, toMetres } from './geo.js';
import { NavigationController } from './navigation.js';
import { Crowd } from './npc.js';
import { buildPerson, npcLookFor } from './person.js';
import { QualityGovernor } from './quality.js';
import { WorldLayer } from './world-layer.js';

export class Game {
  constructor(viewer, hud, { locationName = 'Demo Street', mode = 'demo' } = {}) {
    this.viewer = viewer;
    this.hud = hud;
    this.locationName = locationName;
    this.mode = mode;

    this.targetCameraHeight = Number(loadPreference(PREF_KEYS.cameraHeight, CONFIG.viewer.cameraHeightDefault))
      || CONFIG.viewer.cameraHeightDefault;
    this.cameraHeight = this.targetCameraHeight;
    this.crowdOn = loadPreference(PREF_KEYS.crowdOn, 'true') !== 'false';

    this.governor = new QualityGovernor();
    this.crowd = new Crowd({
      max: CONFIG.npc.maxCount,
      radius: CONFIG.npc.radius,
      fadeInDist: CONFIG.npc.fadeInDist,
      cameraFadeNear: CONFIG.npc.cameraFadeNear,
      cameraFadeFar: CONFIG.npc.cameraFadeFar,
      horizonFadeStart: CONFIG.npc.horizonFadeStart,
    });

    this.player = { x: 0, y: 0, heading: 0, targetHeading: 0, speed: 0, moving: false };
    this.target = { x: 0, y: 0 };
    this.cameraPos = { x: 0, y: 0 };
    this.travel = 0; // street direction (degrees)
    this.facing = 0; // camera look bearing when stepping
    this.imageAltitude = 0;
    this.distanceWalked = 0;
    this.isPano = true;
    this.statsTimer = 0;
    this.listeners = new Map();
    this._cleanups = [];
  }

  /** Lightweight event bus for future audio, mission, weather, and map modules. */
  on(event, fn) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event).add(fn);
    return () => this.off(event, fn);
  }

  off(event, fn) {
    this.listeners.get(event)?.delete(fn);
  }

  emit(event, payload) {
    this.listeners.get(event)?.forEach((fn) => {
      try { fn(payload); } catch (err) { console.error(`[game] listener error (${event}):`, err); }
    });
  }

  async start(imageId) {
    const image = await this.viewer.moveTo(imageId);
    this.origin = image.lngLat;
    this.prev = { x: 0, y: 0 };
    this.cameraPos = { x: 0, y: 0 };
    this.travel = image.compassAngle ?? 0;
    this.facing = this.travel;
    this.imageAltitude = image.computedAltitude ?? 0;
    this.isPano = image.cameraType === 'spherical';

    const playerMesh = await createPlayerCharacter();
    this.layer = new WorldLayer({ origin: this.origin, onTick: (dt) => this.tick(dt) });

    this.layer.add({
      object: playerMesh,
      fadeable: false,
      get x() { return this.state.x; },
      get y() { return this.state.y; },
      get heading() { return this.state.heading; },
      get moving() { return this.state.moving; },
      get speedRatio() { return Math.min(1, this.state.speed / CONFIG.player.walkSpeed); },
      get cadence() { return Math.max(0.75, Math.min(1.25, this.state.speed / 1.6)); },
      state: this.player,
    });

    this.npcEntities = this.crowd.npcs.map((npc, i) => {
      const entity = {
        object: buildPerson(npcLookFor(i)),
        visible: false,
        state: npc,
        get x() { return this.state.x; },
        get y() { return this.state.y; },
        get heading() { return this.state.heading; },
        get moving() { return this.state.mode === 'walk' && this.state.currentSpeed > 0.12; },
        get speedRatio() { return Math.min(1, this.state.currentSpeed / Math.max(0.5, this.state.speed)); },
        get cadence() { return Math.max(0.65, Math.min(1.35, this.state.currentSpeed / 1.25)); },
        get opacity() { return this.state.opacity; },
      };
      this.layer.add(entity);
      return entity;
    });

    this.player.heading = this.travel;
    this.player.targetHeading = this.travel;
    this.placePlayer(image, 0);

    this.viewer.addCustomRenderer(this.layer);

    this.onImageHandler = (e) => this.onImage(e.image);
    this.viewer.on('image', this.onImageHandler);

    this.nav = new NavigationController(this.viewer, {
      onStateChange: (state) => {
        this.controls?.setNavState(state);
        this.emit('navstate', state);
      },
    });

    this.controls = new GameControls({
      stickEl: this.hud.stick,
      puckEl: this.hud.stickPuck,
      btnUp: this.hud.dirUp,
      btnDown: this.hud.dirDown,
      btnLeft: this.hud.dirLeft,
      btnRight: this.hud.dirRight,
      onAction: (action) => this.step(action),
      onToggleHud: () => this.hud.toggleDrawer?.(),
    });

    this.bindSettings();
    this.updateReadouts(this.governor.level);
    this.emit('ready', { image, mode: this.mode, locationName: this.locationName });
  }

  placePlayer(image, lag) {
    const here = toMetres(this.origin, image.lngLat);
    this.cameraPos = here;
    const { fx, fy } = axes(this.facing);
    this.target = {
      x: here.x + fx * CONFIG.player.distanceAhead,
      y: here.y + fy * CONFIG.player.distanceAhead,
    };
    if (lag <= 0) {
      this.player.x = this.target.x;
      this.player.y = this.target.y;
    } else {
      // Smoothly reposition behind target so the player walks forward instead of teleporting far.
      const desiredX = this.target.x - fx * lag;
      const desiredY = this.target.y - fy * lag;
      const jump = Math.hypot(desiredX - this.player.x, desiredY - this.player.y);
      if (jump > 6.5) {
        this.player.x = desiredX;
        this.player.y = desiredY;
      }
    }
    this.player.targetHeading = this.travel;
  }

  onImage(image) {
    const here = toMetres(this.origin, image.lngLat);
    const moved = Math.hypot(here.x - this.prev.x, here.y - this.prev.y);
    if (moved > 0.5) {
      this.travel = bearingBetween(this.prev, here);
      this.distanceWalked += moved;
    }
    this.prev = here;
    this.imageAltitude = image.computedAltitude ?? this.imageAltitude;
    this.isPano = image.cameraType === 'spherical';
    this.placePlayer(image, CONFIG.player.catchUpLag);
    this.emit('image', { image, moved, distanceWalked: this.distanceWalked });
  }

  tick(dt) {
    const p = this.player;
    const dx = this.target.x - p.x;
    const dy = this.target.y - p.y;
    const dist = Math.hypot(dx, dy);

    // Smooth locomotion & speed easing so Idle <-> Walk blends naturally.
    const desiredSpeed = dist > 0.08
      ? Math.min(CONFIG.player.walkSpeed, Math.max(0.55, dist * 1.35))
      : 0;
    p.speed = damp(p.speed, desiredSpeed, dist > 0.08 ? 7.5 : 8.5, dt);
    p.moving = p.speed > 0.14;

    if (dist > 0.04) {
      const move = Math.min(dist, p.speed * dt);
      p.x += (dx / dist) * move;
      p.y += (dy / dist) * move;
      // Gently align heading toward actual walk vector when moving.
      p.targetHeading = bearingBetween({ x: 0, y: 0 }, { x: dx, y: dy });
    } else {
      p.targetHeading = this.travel;
    }

    p.heading = lerpAngle(p.heading, p.targetHeading, Math.min(1, dt * 6.5));

    // Smoothly damp camera height adjustments.
    this.cameraHeight = damp(this.cameraHeight, this.targetCameraHeight, 10, dt);
    this.layer.ground = this.imageAltitude - this.cameraHeight;

    // Update automatic quality governor & sidewalk NPC crowd.
    const level = this.governor.frame(dt * 1000);
    const activeTarget = this.crowdOn ? this.governor.settings.npcs : 0;
    this.crowd.setActive(activeTarget);
    this.crowd.update(dt, p, this.travel, this.cameraPos);
    for (let i = 0; i < this.npcEntities.length; i += 1) {
      this.npcEntities[i].visible = i < this.crowd.active;
    }

    this.statsTimer += dt;
    if (this.statsTimer > 0.45) {
      this.statsTimer = 0;
      this.updateReadouts(level);
    }
  }

  compassLabel(deg) {
    const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
    const idx = Math.round(normDeg(deg) / 45) % 8;
    return `${dirs[idx]} · ${String(Math.round(normDeg(deg))).padStart(3, '0')}°`;
  }

  updateReadouts(level) {
    if (this.hud.heading) this.hud.heading.textContent = this.compassLabel(this.facing);
    if (this.hud.distance) this.hud.distance.textContent = `${Math.round(this.distanceWalked)} m`;
    if (this.hud.stats) {
      const format = this.isPano ? '360°' : 'Flat';
      this.hud.stats.textContent =
        `${Math.round(this.governor.fps)} fps · Quality ${level + 1}/5 · ${this.crowd.active} NPCs · ${format}`;
    }
    this.emit('quality', { level, fps: this.governor.fps, npcs: this.crowd.active });
  }

  async step(action) {
    if (!this.nav) return;
    try {
      const pov = await this.viewer.getPointOfView();
      this.facing = pov.bearing;
    } catch {
      // Keep previous facing if viewer isn't ready yet.
    }

    const res = await this.nav.step(action);
    if (res.moved) {
      this.hud.setFeedback?.('');
      this.emit('step', { action, image: res.image });
    } else if (res.reason === 'end' || res.reason === 'unavailable') {
      this.hud.setFeedback?.('No street imagery that way — try looking another direction.');
    }
  }

  bindSettings() {
    const { height, heightOut, crowdToggle } = this.hud;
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

    if (crowdToggle) {
      crowdToggle.checked = this.crowdOn;
      on(crowdToggle, 'change', () => {
        this.crowdOn = crowdToggle.checked;
        savePreference(PREF_KEYS.crowdOn, this.crowdOn);
      });
    }
  }

  dispose() {
    this._cleanups.forEach((fn) => fn());
    this._cleanups = [];
    this.controls?.dispose();
    this.nav?.dispose();
    try {
      if (this.onImageHandler) this.viewer.off('image', this.onImageHandler);
    } catch {
      // Ignore if viewer already removed.
    }
    this.listeners.clear();
  }
}
