// Pure geographical exploration-zone manager (zero DOM dependencies).
// Each selected destination creates a circular Haversine boundary within which
// buildings, businesses, and panoramic viewpoints are discovered progressively.
import { CONFIG, EXPLORATION_SETTINGS } from './config.js';
import { formatDistance, haversineMetres } from './geo.js';

export class ExplorationZone {
  constructor(origin, radiusMetres = EXPLORATION_SETTINGS.defaultRadius) {
    this.origin = {
      id: origin?.id ?? `dest-${Date.now()}`,
      name: origin?.name ?? 'Selected destination',
      shortName: origin?.shortName ?? origin?.name ?? 'Selected destination',
      lat: Number(origin?.lat ?? 0),
      lng: Number(origin?.lng ?? 0),
      demo: Boolean(origin?.demo),
    };
    this.allowedRadii = [...EXPLORATION_SETTINGS.allowedRadii];
    this.radiusMetres = this._normalizeRadius(radiusMetres);
    this.discoveredIds = new Set();
    this.dismissedIds = new Set();
    this.notifiedIds = new Set();
    this.edgeDismissedRadius = null;
  }

  _normalizeRadius(value) {
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) return EXPLORATION_SETTINGS.defaultRadius;
    return Math.min(Math.max(n, 100), 5000);
  }

  /** True great-circle distance (metres) from the destination centre. */
  distanceFromCenter(coords) {
    if (!coords || !Number.isFinite(coords.lat) || !Number.isFinite(coords.lng)) return Infinity;
    return haversineMetres(this.origin, coords);
  }

  /** True if `coords` sits inside the circular exploration zone boundary. */
  contains(coords) {
    return this.distanceFromCenter(coords) <= this.radiusMetres;
  }

  /** Remaining metres before reaching the outer edge of the exploration boundary. */
  distanceToEdge(coords) {
    return Math.max(0, this.radiusMetres - this.distanceFromCenter(coords));
  }

  /** True when the viewpoint is inside the warning band near the zone boundary (or outside it). */
  isApproachingEdge(coords) {
    const dist = this.distanceFromCenter(coords);
    if (dist > this.radiusMetres) return true;
    const band = Math.max(
      CONFIG.places.edgeWarningMinMetres,
      this.radiusMetres * CONFIG.places.edgeWarningRatio,
    );
    return (this.radiusMetres - dist) <= band;
  }

  /** Next larger allowed exploration radius (e.g. 500 -> 1000 -> 2000), or null at max. */
  nextLargerRadius() {
    const next = this.allowedRadii.find((r) => r > this.radiusMetres);
    return next ?? null;
  }

  /** Should we show the gentle edge-expansion prompt right now? */
  shouldPromptExpand(coords) {
    if (this.edgeDismissedRadius === this.radiusMetres) return false;
    return this.isApproachingEdge(coords) && this.nextLargerRadius() !== null;
  }

  dismissEdgePrompt() {
    this.edgeDismissedRadius = this.radiusMetres;
  }

  /**
   * Expand or update the radius while preserving the original destination,
   * discovered history, and dismissed items (zero duplicate records).
   */
  setRadius(newRadius) {
    const previousRadius = this.radiusMetres;
    this.radiusMetres = this._normalizeRadius(newRadius);
    if (this.radiusMetres !== previousRadius) {
      this.edgeDismissedRadius = null;
    }
    return {
      changed: this.radiusMetres !== previousRadius,
      previousRadius,
      radiusMetres: this.radiusMetres,
      expanded: this.radiusMetres > previousRadius,
    };
  }

  /** Expand one tier up in `allowedRadii`. */
  expandToNextTier() {
    const next = this.nextLargerRadius();
    if (!next) return { changed: false, previousRadius: this.radiusMetres, radiusMetres: this.radiusMetres, expanded: false };
    return this.setRadius(next);
  }

  markDiscovered(id) {
    if (id) this.discoveredIds.add(id);
  }

  markNotified(id) {
    if (id) this.notifiedIds.add(id);
  }

  dismiss(id) {
    if (!id) return;
    this.dismissedIds.add(id);
    this.notifiedIds.add(id);
  }

  isDismissed(id) {
    return this.dismissedIds.has(id);
  }

  hasNotified(id) {
    return this.notifiedIds.has(id);
  }

  get label() {
    return `${formatDistance(this.radiusMetres)} zone`;
  }
}
