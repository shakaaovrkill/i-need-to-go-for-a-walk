// Lightweight adaptive performance governor (no NPCs, no character shadows).
// Tunes visible marker density and preload eagerness for smooth panoramic browsing on low-spec laptops.
// Pure logic: no browser dependencies.

export const LEVELS = [
  { name: 'Battery', maxMarkers: 4, preloadScale: 0.7 },
  { name: 'Balanced', maxMarkers: 6, preloadScale: 0.85 },
  { name: 'High', maxMarkers: 8, preloadScale: 1.0 },
];

const SLOW_MS = 1000 / 24;
const FAST_MS = 1000 / 50;
const IDLE_GAP_MS = 250;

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
