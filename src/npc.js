// NPC walking rules. Pure logic: positions are metres (x east, y north)
// from a fixed origin. Drawing lives in person.js and world-layer.js.
//
// Trick for realism: photos give us no map of walls, but we know which way
// the street runs. NPCs only walk ALONG the street direction, on the
// pavement strips at each side, so they stay out of buildings.
import { axes } from './geo.js';

const SIDE_MIN = 4.0; // metres from the street centre line
const SIDE_MAX = 7.0;

export class Crowd {
  constructor({ radius = 45, max = 10, rng = Math.random } = {}) {
    this.radius = radius;
    this.rng = rng;
    this.npcs = Array.from({ length: max }, () => ({ placed: false }));
    this.active = 0;
  }

  setActive(n) {
    this.active = Math.max(0, Math.min(n, this.npcs.length));
  }

  range(a, b) { return a + (b - a) * this.rng(); }

  update(dt, player, streetBearing) {
    for (let i = 0; i < this.active; i += 1) {
      const n = this.npcs[i];
      if (!n.placed) this.place(n, player, streetBearing, true);

      n.timer -= dt;
      if (n.mode === 'walk') {
        n.x += n.dx * n.speed * dt;
        n.y += n.dy * n.speed * dt;
        if (n.timer <= 0) this.nextAction(n);
      } else if (n.timer <= 0) {
        n.mode = 'walk';
        n.timer = this.range(4, 10);
      }

      const far = Math.hypot(n.x - player.x, n.y - player.y) > this.radius;
      if (far) this.place(n, player, streetBearing, false);
    }
  }

  nextAction(n) {
    const roll = this.rng();
    if (roll < 0.25) {
      n.mode = 'wait';
      n.timer = this.range(1, 4);
    } else if (roll < 0.4) {
      n.dx = -n.dx; n.dy = -n.dy;
      n.heading = (n.heading + 180) % 360;
      n.timer = this.range(4, 10);
    } else {
      n.timer = this.range(4, 10);
    }
  }

  place(n, player, streetBearing, spread) {
    const { fx, fy, rx, ry } = axes(streetBearing);
    let along;
    if (spread) {
      along = this.range(-0.9, 0.9) * this.radius;
      if (Math.abs(along) < 8) along = along < 0 ? -8 : 8;
    } else {
      // Re-enter at the far edge, mostly in front where the player looks.
      const edge = this.range(0.6, 0.95) * this.radius;
      along = this.rng() < 0.7 ? edge : -edge;
    }
    const side = (this.rng() < 0.5 ? -1 : 1) * this.range(SIDE_MIN, SIDE_MAX);
    const sign = this.rng() < 0.5 ? 1 : -1;
    n.x = player.x + fx * along + rx * side;
    n.y = player.y + fy * along + ry * side;
    n.dx = fx * sign;
    n.dy = fy * sign;
    n.heading = (streetBearing + (sign < 0 ? 180 : 0)) % 360;
    n.speed = this.range(1.0, 1.6);
    n.mode = 'walk';
    n.timer = this.range(2, 10);
    n.phase = this.rng() * 6.28;
    n.placed = true;
  }
}
