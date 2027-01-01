// Pure panoramic viewpoint navigation controller (no walking simulation, no bottom arrows).
// Manages real MapillaryJS 4.1.2 viewpoint transitions with brief smooth crossfades,
// and filters candidate viewpoints inside the active ExplorationZone.
import { CONFIG } from './config.js';
import { bearingBetweenLngLat, haversineMetres, shortestAngleDelta } from './geo.js';

export class NavigationController {
  constructor(viewer, { onTransition } = {}) {
    this.viewer = viewer;
    this.onTransition = onTransition;
    this.currentImage = null;
    this.busy = false;
    this._onImage = (e) => {
      this.currentImage = e?.image ?? null;
    };
    viewer.on('image', this._onImage);
  }

  /**
   * Move smoothly to a specific real Mapillary viewpoint ID with a gentle visual transition.
   */
  async moveToViewpoint(imageId) {
    if (!imageId || this.busy) return { moved: false, reason: this.busy ? 'busy' : 'invalid' };
    this.busy = true;
    this.onTransition?.('start');
    try {
      // Allow brief crossfade fade-in before swapping the panoramic sphere.
      await new Promise((resolve) => globalThis.setTimeout?.(resolve, Math.round(CONFIG.viewer.crossfadeMs * 0.45)) ?? resolve());
      let lastError = null;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          const image = await this.viewer.moveTo(imageId);
          this.currentImage = image;
          return { moved: true, image };
        } catch (error) {
          lastError = error;
          const msg = String(error?.message || error || '');
          const isCancelled = error?.name === 'CancelMapillaryError' || /cancelled/i.test(msg);
          const isTransient = /request timeout|request error|response empty/i.test(msg);
          if (isCancelled || !isTransient || attempt === 1) break;
          await new Promise((resolve) => globalThis.setTimeout?.(resolve, CONFIG.viewer.moveRetryDelayMs ?? 350) ?? resolve());
        }
      }
      const isTimeout = /request timeout|timed out/i.test(String(lastError?.message || ''));
      return { moved: false, reason: isTimeout ? 'timeout' : 'error', error: lastError };
    } finally {
      this.busy = false;
      this.onTransition?.('end');
    }
  }

  /** Return nearby viewpoints strictly inside `zone`, sorted by proximity. */
  getViewpointsInZone(viewpoints, zone, currentCoords, excludeId = null) {
    if (!Array.isArray(viewpoints) || !zone) return [];
    return viewpoints
      .filter((vp) => vp?.id && vp.id !== excludeId && zone.contains(vp))
      .map((vp) => ({
        ...vp,
        distance: currentCoords ? haversineMetres(currentCoords, vp) : 0,
      }))
      .sort((a, b) => a.distance - b.distance);
  }

  /** Find the BEST available viewpoint inside `zone` for viewing `targetCoords` (not merely nearest). */
  findNearestToTarget(viewpoints, targetCoords, zone, excludeId = null) {
    const candidates = this.getViewpointsInZone(viewpoints, zone, targetCoords, excludeId);
    if (!candidates.length) return null;

    let best = null;
    let bestScore = -Infinity;
    for (const vp of candidates) {
      const bearingToTarget = bearingBetweenLngLat(vp, targetCoords);
      const facingDelta = Math.abs(shortestAngleDelta(vp.compassAngle ?? 0, bearingToTarget));
      let distScore;
      if (vp.distance >= 14 && vp.distance <= 65) distScore = 36 - Math.abs(vp.distance - 32) * 0.16;
      else if (vp.distance < 14) distScore = 18 + (vp.distance / 14) * 10;
      else distScore = Math.max(-20, 26 - (vp.distance - 65) * 0.18);

      const panoScore = vp.isPano ? 32 : 0;
      const facingScore = vp.isPano
        ? 12 - Math.min(180, facingDelta) * 0.04
        : (facingDelta <= 45 ? 24 : facingDelta <= 80 ? 8 : -14);
      const score = distScore + panoScore + facingScore;
      if (score > bestScore) {
        bestScore = score;
        best = vp;
      }
    }
    return best;
  }

  /** Find a viewpoint roughly ahead in a given bearing within `zone`. */
  findViewpointAlongBearing(viewpoints, currentCoords, bearingDeg, zone, excludeId = null) {
    const candidates = this.getViewpointsInZone(viewpoints, zone, currentCoords, excludeId);
    let best = null;
    let bestScore = Infinity;
    for (const vp of candidates) {
      if (vp.distance < 8 || vp.distance > 180) continue;
      const b = bearingBetweenLngLat(currentCoords, vp);
      const delta = Math.abs(shortestAngleDelta(bearingDeg, b));
      if (delta > 65) continue;
      const score = delta * 1.4 + vp.distance * 0.4 - (vp.isPano ? 12 : 0);
      if (score < bestScore) {
        bestScore = score;
        best = vp;
      }
    }
    return best;
  }

  dispose() {
    try {
      this.viewer.off('image', this._onImage);
    } catch {
      // Viewer already removed.
    }
  }
}
