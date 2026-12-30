// Automatic quality. Watches frame times and changes how many NPCs are
// drawn, so the game stays smooth without removing any feature for good.
// Pure logic: no browser code.

export const LEVELS = [
  { npcs: 2 },
  { npcs: 4 },
  { npcs: 6 },
  { npcs: 8 },
  { npcs: 10 },
];

const SLOW_MS = 1000 / 28; // below ~28 fps: do less
const FAST_MS = 1000 / 52; // above ~52 fps: try doing more
const IDLE_GAP_MS = 250; // longer gaps mean nothing was drawing; ignore

export class QualityGovernor {
  constructor({ start = 2, warmupMs = 2000 } = {}) {
    this.level = start;
    this.avg = 1000 / 60;
    this.warmup = warmupMs;
    this.cooldown = 0;
    this.slowDrops = 0;
  }

  get settings() { return LEVELS[this.level]; }
  get fps() { return 1000 / this.avg; }

  /** Call once per drawn frame with the time since the last frame (ms). */
  frame(dt) {
    if (dt > IDLE_GAP_MS) return this.level;
    this.avg += (dt - this.avg) * 0.08;
    if (this.warmup > 0) { this.warmup -= dt; return this.level; }
    this.cooldown -= dt;
    if (this.cooldown > 0) return this.level;

    if (this.avg > SLOW_MS && this.level > 0) {
      this.level -= 1;
      this.slowDrops += 1;
      // Each time we had to drop, wait longer before trying to go back up.
      this.cooldown = 3000 + this.slowDrops * 4000;
    } else if (this.avg < FAST_MS && this.level < LEVELS.length - 1) {
      this.level += 1;
      this.cooldown = 4000;
    }
    return this.level;
  }
}
