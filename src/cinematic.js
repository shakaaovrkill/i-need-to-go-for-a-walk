// Subtle cinematic arrival & camera-framing choreography using ONLY supported
// MapillaryJS 4.1.2 methods (setCenter, setZoom).
// Automatically yields immediately if the user drags the panorama or presses Skip.

function easeOutCubic(t) {
  const k = 1 - Math.max(0, Math.min(1, t));
  return 1 - k * k * k;
}

export class CinematicIntro {
  constructor(viewer, { durationSec = 4.2, onComplete } = {}) {
    this.viewer = viewer;
    this.durationSec = durationSec;
    this.onComplete = onComplete;
    this.elapsed = 0;
    this.active = false;
    this.cancelled = false;
    this._onPointerDown = () => this.cancel();
  }

  start() {
    if (this.active || this.cancelled) return;
    this.active = true;
    this.elapsed = 0;

    // Cancel camera glide instantly the moment the player touches/drags to look around.
    try {
      this.viewer.getContainer()?.addEventListener('pointerdown', this._onPointerDown, { once: true });
    } catch {
      // Ignore if container missing in non-DOM test.
    }

    // Start slightly zoomed-in & elevated tilt looking gently down the street.
    try {
      this.viewer.setZoom(0.32);
      this.viewer.setCenter([0.5, 0.45]);
    } catch {
      // Non-fatal if viewer camera isn't ready yet.
    }
  }

  /** Return character intro progress (0..1) and ease camera toward normal framing. */
  update(dt) {
    if (!this.active || this.cancelled) return 1;
    this.elapsed += dt;
    const raw = Math.min(1, this.elapsed / Math.max(0.5, this.durationSec));
    const eased = easeOutCubic(raw);

    try {
      // Smoothly pull back zoom from subtle cinematic close-in to natural street perspective.
      const zoom = 0.32 * (1 - eased);
      const centerY = 0.45 + 0.06 * eased;
      this.viewer.setZoom(zoom);
      this.viewer.setCenter([0.5, centerY]);
    } catch {
      // Ignore transient camera errors during initial texture load.
    }

    if (raw >= 1) {
      this.active = false;
      this._cleanupListener();
      this.onComplete?.();
    }
    return eased;
  }

  /** Smoothly reset view to the character's walking direction (re-center button). */
  recenter() {
    try {
      this.viewer.setCenter([0.5, 0.51]);
      this.viewer.setZoom(0);
    } catch {
      // Ignore if viewer unavailable.
    }
  }

  cancel() {
    if (!this.active && this.cancelled) return;
    this.cancelled = true;
    this.active = false;
    this._cleanupListener();
    this.onComplete?.();
  }

  _cleanupListener() {
    try {
      this.viewer.getContainer()?.removeEventListener('pointerdown', this._onPointerDown);
    } catch {
      // Ignore.
    }
  }

  dispose() {
    this._cleanupListener();
    this.active = false;
  }
}
