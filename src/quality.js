// Adaptive quality governor (no NPC counts — tunes character visual polish
// and optional pedestrian-detection frequency so low-spec laptops stay smooth).
// Pure logic: no browser dependencies.

export const LEVELS = [
  { name: 'Battery', shadows: 'core', clothDetail: false, pedestrianDetection: false, lookAround: false },
  { name: 'Balanced', shadows: 'core', clothDetail: true, pedestrianDetection: false, lookAround: true },
  { name: 'High', shadows: 'layered', clothDetail: true, pedestrianDetection: true, lookAround: true },
];

const SLOW_MS = 1000 / 26; // below ~26 fps: ease back
const FAST_MS = 1000 / 50; // above ~50 fps: enable richer polish
const IDLE_GAP_MS = 250; // ignore hidden-tab pauses

export class QualityGovernor {
  constructor({ start = 2, warmupMs = 2000 } = {}) {
    this.level = Math.max(0, Math.min(start, LEVELS.length - 1));
    this.avg = 1000 / 60;
    this.warmup = warmupMs;
    this.cooldown = 0;
    this.slowDrops = 0;
  }

  get settings() { return LEVELS[this.level]; }
  get fps() { return 1000 / this.avg; }

  frame(dt) {
    if (dt > IDLE_GAP_MS) return this.level;
    this.avg += (dt - this.avg) * 0.08;
    if (this.warmup > 0) { this.warmup -= dt; return this.level; }
    this.cooldown -= dt;
    if (this.cooldown > 0) return this.level;

    if (this.avg > SLOW_MS && this.level > 0) {
      this.level -= 1;
      this.slowDrops += 1;
      this.cooldown = 3000 + this.slowDrops * 3500;
    } else if (this.avg < FAST_MS && this.level < LEVELS.length - 1) {
      this.level += 1;
      this.cooldown = 4500;
    }
    return this.level;
  }
}
