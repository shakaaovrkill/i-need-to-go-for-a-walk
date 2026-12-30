// Connects the viewer, the player, the NPCs and the on-screen controls.
import { NavigationDirection } from 'mapillary-js';
import { Crowd } from './npc.js';
import { buildPerson, SHIRTS, PANTS, SKINS } from './person.js';
import { QualityGovernor } from './quality.js';
import { WorldLayer } from './world-layer.js';
import { axes, bearingBetween, toMetres, walkDirection } from './geo.js';

const PLAYER_DISTANCE = 5; // metres in front of the camera
const CATCH_UP_LAG = 2; // after a step the player is this far behind, then walks up
const PLAYER_SPEED = 2.2;
const MAX_NPCS = 10;

function save(key, value) { try { localStorage.setItem(key, String(value)); } catch {} }
function load(key, fallback) {
  try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; }
}

export class Game {
  constructor(viewer, hud) {
    this.viewer = viewer;
    this.hud = hud; // { height, heightOut, crowdToggle, stats, hint, forward, back }
    this.cameraHeight = Number(load('cameraHeight', 2)) || 2;
    this.crowdOn = load('crowdOn', 'true') !== 'false';
    this.governor = new QualityGovernor();
    this.crowd = new Crowd({ max: MAX_NPCS });
    this.player = { x: 0, y: 0, heading: 0, moving: false, phase: 0 };
    this.target = { x: 0, y: 0 };
    this.travel = 0; // direction we last moved; also the street direction
    this.facing = 0; // direction the camera looked when we last stepped
    this.imageAltitude = 0;
    this.statsTimer = 0;
    this.busy = false;
  }

  async start(imageId) {
    const image = await this.viewer.moveTo(imageId);
    this.origin = image.lngLat;
    this.travel = image.compassAngle;
    this.facing = this.travel;
    this.prev = { x: 0, y: 0 };
    this.imageAltitude = image.computedAltitude;

    this.layer = new WorldLayer({ origin: this.origin, onTick: (dt) => this.tick(dt) });
    this.layer.add(this.makeEntity(
      { shirt: 0xd9534f, pants: 0x223355, skin: SKINS[1] }, this.player,
    ));
    this.npcEntities = this.crowd.npcs.map((npc, i) => {
      const entity = this.makeEntity({
        shirt: SHIRTS[(i * 3) % SHIRTS.length],
        pants: PANTS[i % PANTS.length],
        skin: SKINS[(i * 2) % SKINS.length],
      }, npc);
      entity.visible = false;
      this.layer.add(entity);
      return entity;
    });

    this.placePlayer(image, 0);
    this.viewer.addCustomRenderer(this.layer);
    this.viewer.on('image', (e) => this.onImage(e.image));
    this.bindControls();
    this.hud.hint.textContent = 'W / S or the buttons: walk. Drag to look around.';
  }

  makeEntity(look, state) {
    const entity = { object: buildPerson(look), phase: 0, state };
    Object.defineProperties(entity, {
      x: { get: () => state.x ?? 0 }, y: { get: () => state.y ?? 0 },
      heading: { get: () => state.heading ?? 0 },
      moving: { get: () => (state.mode ? state.mode === 'walk' : state.moving) },
    });
    return entity;
  }

  // Put the player in front of the camera, where it is looking when we step.
  // `lag` = metres behind that spot, so the player visibly walks up to it.
  placePlayer(image, lag) {
    const here = toMetres(this.origin, image.lngLat);
    const { fx, fy } = axes(this.facing);
    this.target = { x: here.x + fx * PLAYER_DISTANCE, y: here.y + fy * PLAYER_DISTANCE };
    this.player.x = this.target.x - fx * lag;
    this.player.y = this.target.y - fy * lag;
    this.player.heading = this.travel;
  }

  onImage(image) {
    const here = toMetres(this.origin, image.lngLat);
    if (Math.hypot(here.x - this.prev.x, here.y - this.prev.y) > 0.5) {
      this.travel = bearingBetween(this.prev, here);
    }
    this.prev = here;
    this.imageAltitude = image.computedAltitude;
    this.placePlayer(image, CATCH_UP_LAG);
  }

  tick(dt) {
    const p = this.player;
    const dx = this.target.x - p.x;
    const dy = this.target.y - p.y;
    const dist = Math.hypot(dx, dy);
    p.moving = dist > 0.05;
    if (p.moving) {
      const step = Math.min(dist, PLAYER_SPEED * dt);
      p.x += (dx / dist) * step;
      p.y += (dy / dist) * step;
    }
    p.heading = this.travel;

    this.layer.ground = this.imageAltitude - this.cameraHeight;

    const level = this.governor.frame(dt * 1000);
    this.crowd.setActive(this.crowdOn ? this.governor.settings.npcs : 0);
    this.crowd.update(dt, p, this.travel);
    this.npcEntities.forEach((e, i) => { e.visible = i < this.crowd.active; });

    this.statsTimer += dt;
    if (this.statsTimer > 0.5) {
      this.statsTimer = 0;
      this.hud.stats.textContent =
        `${Math.round(this.governor.fps)} fps · quality ${level + 1}/5 · ${this.crowd.active} NPCs`;
    }
  }

  async step(forward) {
    if (this.busy) return;
    this.busy = true;
    try {
      const [pov, image] = await Promise.all([this.viewer.getPointOfView(), this.viewer.getImage()]);
      this.facing = pov.bearing;
      const dir = walkDirection(pov.bearing, image.compassAngle, forward);
      await this.viewer.moveDir(dir === 'next' ? NavigationDirection.Next : NavigationDirection.Prev);
      this.hud.hint.textContent = 'W / S or the buttons: walk. Drag to look around.';
    } catch {
      this.hud.hint.textContent = 'No more photos that way. Look another way, or use the arrows on the ground.';
    } finally {
      this.busy = false;
    }
  }

  // Holding a key or button keeps walking.
  hold(forward) {
    if (this.holding) return;
    this.holding = true;
    (async () => {
      while (this.holding) {
        await this.step(forward);
        await new Promise((r) => setTimeout(r, 60));
      }
    })();
  }

  release() { this.holding = false; }

  bindControls() {
    const { height, heightOut, crowdToggle, forward, back } = this.hud;
    height.value = this.cameraHeight;
    heightOut.textContent = `${this.cameraHeight.toFixed(1)} m`;
    height.addEventListener('input', () => {
      this.cameraHeight = Number(height.value);
      heightOut.textContent = `${this.cameraHeight.toFixed(1)} m`;
      save('cameraHeight', this.cameraHeight);
    });
    crowdToggle.checked = this.crowdOn;
    crowdToggle.addEventListener('change', () => {
      this.crowdOn = crowdToggle.checked;
      save('crowdOn', this.crowdOn);
    });

    for (const [button, fwd] of [[forward, true], [back, false]]) {
      button.addEventListener('pointerdown', (e) => { e.preventDefault(); this.hold(fwd); });
      for (const type of ['pointerup', 'pointerleave', 'pointercancel']) {
        button.addEventListener(type, () => this.release());
      }
    }
    window.addEventListener('keydown', (e) => {
      if (e.target.tagName === 'INPUT') return;
      if (e.key === 'w' || e.key === 'W') this.hold(true);
      if (e.key === 's' || e.key === 'S') this.hold(false);
    });
    window.addEventListener('keyup', (e) => {
      if ('wWsS'.includes(e.key)) this.release();
    });
  }
}
