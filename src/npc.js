// NPC walking rules. Pure logic: positions are metres (x east, y north)
// from a fixed origin. Rendering lives in person.js and world-layer.js.
//
// Realism approach:
// - Mapillary photos do not supply a live building map or per-pixel occlusion.
// - NPCs are deterministically distributed along left/right sidewalk lanes
//   (4.0 to 7.0 m from the street centre line), with minimum along-lane spacing
//   so they do not clump or stack inside each other.
// - Each NPC has a natural speed profile (stroller / walker / commuter),
//   smooth acceleration/deceleration, smooth heading turns, and opacity fading
//   for spawn/despawn, camera proximity, and distant horizon blending.
import { axes, lerpAngle, normDeg, angleDiff } from './geo.js';

const SIDE_MIN = 4.0; // metres from street centre line
const SIDE_MAX = 7.0;
const MIN_LANE_SPACING = 3.2; // metres between NPCs on the same side

// Deterministic sidewalk lanes (left/right, inner/outer)
const LANES = [
  { side: -1, offset: 4.5, dirPref: 1 },  // left inner (going with street)
  { side: 1, offset: 4.6, dirPref: -1 },  // right inner (coming opposite)
  { side: -1, offset: 6.2, dirPref: -1 }, // left outer
  { side: 1, offset: 6.3, dirPref: 1 },   // right outer
];

const SPEED_PROFILES = [
  { name: 'stroller', min: 0.92, max: 1.15 },
  { name: 'walker', min: 1.22, max: 1.48 },
  { name: 'commuter', min: 1.50, max: 1.78 },
];

export function createSeededRng(seed = 2026) {
  let state = seed >>> 0 || 1;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

export class Crowd {
  constructor({
    radius = 45,
    max = 10,
    rng = createSeededRng(42),
    fadeInDist = 4.5,
    cameraFadeNear = 2.0,
    cameraFadeFar = 3.5,
    horizonFadeStart = 30,
  } = {}) {
    this.radius = radius;
    this.rng = rng;
    this.fadeInDist = fadeInDist;
    this.cameraFadeNear = cameraFadeNear;
    this.cameraFadeFar = cameraFadeFar;
    this.horizonFadeStart = horizonFadeStart;
    this.npcs = Array.from({ length: max }, (_, idx) => ({
      id: idx,
      laneIndex: idx % LANES.length,
      placed: false,
      mode: 'walk',
      x: 0,
      y: 0,
      dx: 0,
      dy: 1,
      heading: 0,
      targetHeading: 0,
      speed: 1.3,
      currentSpeed: 0,
      timer: 0,
      phase: 0,
      age: 0,
      opacity: 0,
      laneSide: LANES[idx % LANES.length].side,
      laneOffset: LANES[idx % LANES.length].offset,
    }));
    this.active = 0;
  }

  setActive(n) {
    this.active = Math.max(0, Math.min(n, this.npcs.length));
  }

  range(a, b) { return a + (b - a) * this.rng(); }

  update(dt, player, streetBearing, cameraPos = null) {
    const safeDt = Math.max(0, dt);
    for (let i = 0; i < this.active; i += 1) {
      const n = this.npcs[i];
      if (!n.placed) this.place(n, player, streetBearing, true);

      n.age += safeDt;
      n.timer -= safeDt;

      // Smoothly turn heading toward targetHeading without snapping 180° in one frame.
      if (angleDiff(n.heading, n.targetHeading) > 0.25) {
        n.heading = lerpAngle(n.heading, n.targetHeading, Math.min(1, safeDt * 6.5));
      } else {
        n.heading = n.targetHeading;
      }

      if (n.mode === 'walk') {
        // Gentle acceleration toward target cruise speed.
        n.currentSpeed += (n.speed - n.currentSpeed) * Math.min(1, safeDt * 4.5);
        n.x += n.dx * n.speed * safeDt;
        n.y += n.dy * n.speed * safeDt;
        if (n.timer <= 0) this.nextAction(n, streetBearing);
      } else if (n.mode === 'turn') {
        // Slow down briefly while pivoting smoothly, then resume walking.
        n.currentSpeed += (0 - n.currentSpeed) * Math.min(1, safeDt * 7.0);
        if (n.timer <= 0) {
          n.mode = 'walk';
          n.timer = this.range(5, 11);
        }
      } else {
        // Waiting: stand completely still on the sidewalk while animation eases to Idle.
        n.currentSpeed += (0 - n.currentSpeed) * Math.min(1, safeDt * 6.0);
        if (n.timer <= 0) {
          n.mode = 'walk';
          n.timer = this.range(4, 10);
        }
      }

      const distFromPlayer = Math.hypot(n.x - player.x, n.y - player.y);
      if (distFromPlayer > this.radius) {
        this.place(n, player, streetBearing, false);
      }

      // Compute smooth visual opacity: spawn fade + horizon fade + camera lens fade.
      const spawnAlpha = Math.min(1, n.age / 1.1);
      const horizonRange = Math.max(1, this.radius - this.horizonFadeStart);
      const horizonAlpha = distFromPlayer <= this.horizonFadeStart
        ? 1
        : Math.max(0.05, 1 - (distFromPlayer - this.horizonFadeStart) / horizonRange);

      let camAlpha = 1;
      if (cameraPos) {
        const dc = Math.hypot(n.x - cameraPos.x, n.y - cameraPos.y);
        if (dc < this.cameraFadeFar) {
          camAlpha = Math.max(0, (dc - this.cameraFadeNear) / Math.max(0.1, this.cameraFadeFar - this.cameraFadeNear));
        }
      }

      n.opacity = spawnAlpha * horizonAlpha * camAlpha;
    }
  }

  nextAction(n, streetBearing) {
    const roll = this.rng();
    if (roll < 0.24) {
      n.mode = 'wait';
      n.timer = this.range(1.4, 4.2);
    } else if (roll < 0.36) {
      // Natural turn-around along the sidewalk lane.
      n.dx = -n.dx;
      n.dy = -n.dy;
      n.targetHeading = normDeg(n.targetHeading + 180);
      n.mode = 'turn';
      n.timer = 0.65;
    } else {
      // Slightly vary walking pace for natural cadence.
      const profile = SPEED_PROFILES[n.id % SPEED_PROFILES.length];
      n.speed = this.range(profile.min, profile.max);
      n.targetHeading = n.targetHeading % 360;
      if (!Number.isFinite(n.targetHeading)) n.targetHeading = normDeg(streetBearing);
      n.timer = this.range(4.5, 10.5);
    }
  }

  hasSpacing(candidateX, candidateY, selfId) {
    for (let i = 0; i < this.active; i += 1) {
      const other = this.npcs[i];
      if (!other.placed || other.id === selfId) continue;
      if (Math.hypot(other.x - candidateX, other.y - candidateY) < MIN_LANE_SPACING) {
        return false;
      }
    }
    return true;
  }

  place(n, player, streetBearing, spread) {
    const { fx, fy, rx, ry } = axes(streetBearing);
    const lane = LANES[n.laneIndex];
    const jitter = (this.rng() - 0.5) * 0.6;
    const clampedOffset = Math.max(SIDE_MIN, Math.min(SIDE_MAX, lane.offset + jitter));
    const side = lane.side * clampedOffset;

    let along = 0;
    let x = player.x;
    let y = player.y;

    for (let attempt = 0; attempt < 6; attempt += 1) {
      if (spread) {
        // Deterministically spread initial crowd smoothly along both directions of the block.
        const slotRatio = ((n.id + 0.5) / Math.max(1, this.npcs.length)) * 1.72 - 0.86;
        const nudge = (this.rng() - 0.5) * 6;
        along = slotRatio * this.radius + nudge;
        if (Math.abs(along) < 7.5) along = along < 0 ? -7.5 : 7.5;
        along = Math.max(-this.radius * 0.9, Math.min(this.radius * 0.9, along));
      } else {
        // Recycle smoothly at the far horizon edge, mostly ahead of the player.
        const edge = this.range(0.68, 0.94) * this.radius;
        along = this.rng() < 0.72 ? edge : -edge;
      }

      x = player.x + fx * along + rx * side;
      y = player.y + fy * along + ry * side;
      if (this.hasSpacing(x, y, n.id)) break;
    }

    const sign = this.rng() < 0.75 ? lane.dirPref : -lane.dirPref;
    const profile = SPEED_PROFILES[n.id % SPEED_PROFILES.length];
    const targetHeading = normDeg(streetBearing + (sign < 0 ? 180 : 0));

    n.x = x;
    n.y = y;
    n.dx = fx * sign;
    n.dy = fy * sign;
    n.heading = targetHeading;
    n.targetHeading = targetHeading;
    n.speed = this.range(profile.min, profile.max);
    n.currentSpeed = n.speed * 0.6;
    n.mode = 'walk';
    n.timer = this.range(2.5, 9.5);
    n.phase = this.rng() * 6.28;
    n.laneSide = lane.side;
    n.laneOffset = clampedOffset;
    n.age = spread ? 1.2 : 0.0; // Initial crowd appears right away; recycled NPCs fade in gently
    n.opacity = spread ? 1.0 : 0.0;
    n.placed = true;
  }
}
