// MapillaryJS 4.1.2 graph navigation controller.
// Uses only verified MapillaryJS APIs: sequenceedges, spatialedges, moveDir,
// getImage, getPointOfView. Never fabricates unsupported directions.
import { NavigationDirection } from 'mapillary-js';
import { classifyRelativeTurn, normDeg, shortestAngleDelta, walkDirection } from './geo.js';

export class NavigationController {
  constructor(viewer, { onEdgesChange } = {}) {
    this.viewer = viewer;
    this.onEdgesChange = onEdgesChange;
    this.sequenceEdges = [];
    this.spatialEdges = [];
    this.busy = false;
    this.currentImage = null;

    this._onSequenceEdges = (e) => {
      this.sequenceEdges = e?.status?.edges ?? [];
      this.onEdgesChange?.(this.getSummary());
    };
    this._onSpatialEdges = (e) => {
      this.spatialEdges = e?.status?.edges ?? [];
      this.onEdgesChange?.(this.getSummary());
    };
    this._onImage = (e) => {
      this.currentImage = e?.image ?? null;
      this.onEdgesChange?.(this.getSummary());
    };

    viewer.on('sequenceedges', this._onSequenceEdges);
    viewer.on('spatialedges', this._onSpatialEdges);
    viewer.on('image', this._onImage);
  }

  _hasSpatial(dir) {
    return this.spatialEdges.find((edge) => edge?.data?.direction === dir) ?? null;
  }

  _hasSequence(dir) {
    return this.sequenceEdges.find((edge) => edge?.data?.direction === dir) ?? null;
  }

  getSummary() {
    return {
      isPano: this.currentImage?.cameraType === 'spherical',
      sequenceEdges: this.sequenceEdges.length,
      spatialEdges: this.spatialEdges.length,
      hasLateral: Boolean(
        this._hasSpatial(NavigationDirection.TurnLeft)
        || this._hasSpatial(NavigationDirection.StepLeft)
        || this._hasSpatial(NavigationDirection.TurnRight)
        || this._hasSpatial(NavigationDirection.StepRight),
      ),
      busy: this.busy,
    };
  }

  /**
   * Return the genuinely available forward/left/right route options relative to `headingDeg`.
   * Only includes directions supported by real MapillaryJS edges (never invents fake options).
   */
  getRouteOptions(headingDeg) {
    const options = [];
    const seenKinds = new Set();

    const addOption = (kind, label, direction, bearing) => {
      if (seenKinds.has(kind)) return;
      seenKinds.add(kind);
      options.push({ kind, label, direction, bearing: normDeg(bearing) });
    };

    // Prefer spatial forward/left/right when available because they carry worldMotion/bearing.
    const spFwd = this._hasSpatial(NavigationDirection.StepForward);
    if (spFwd) {
      const b = Number.isFinite(spFwd.data?.worldMotionAzimuth)
        ? (spFwd.data.worldMotionAzimuth * 180) / Math.PI
        : headingDeg;
      addOption('straight', 'Straight ahead', NavigationDirection.StepForward, b);
    }

    const spLeft = this._hasSpatial(NavigationDirection.TurnLeft)
      ?? this._hasSpatial(NavigationDirection.StepLeft);
    if (spLeft) {
      const dir = spLeft.data.direction;
      const b = Number.isFinite(spLeft.data?.worldMotionAzimuth)
        ? (spLeft.data.worldMotionAzimuth * 180) / Math.PI
        : headingDeg - 90;
      addOption('left', 'Left', dir, b);
    }

    const spRight = this._hasSpatial(NavigationDirection.TurnRight)
      ?? this._hasSpatial(NavigationDirection.StepRight);
    if (spRight) {
      const dir = spRight.data.direction;
      const b = Number.isFinite(spRight.data?.worldMotionAzimuth)
        ? (spRight.data.worldMotionAzimuth * 180) / Math.PI
        : headingDeg + 90;
      addOption('right', 'Right', dir, b);
    }

    // Add sequence continuation if not already represented as straight ahead.
    const compass = this.currentImage?.compassAngle ?? headingDeg;
    const seqPref = walkDirection(headingDeg, compass, true);
    const seqDir = seqPref === 'next' ? NavigationDirection.Next : NavigationDirection.Prev;
    const seqEdge = this._hasSequence(seqDir);
    if (seqEdge && !seenKinds.has('straight')) {
      const rel = classifyRelativeTurn(headingDeg, compass);
      const bearing = seqPref === 'next' ? compass : normDeg(compass + 180);
      if (rel !== 'back') {
        addOption('straight', 'Straight ahead', seqDir, bearing);
      }
    }

    // Ensure consistent Left / Straight / Right order.
    const order = { left: 0, straight: 1, right: 2 };
    return options.sort((a, b) => (order[a.kind] ?? 9) - (order[b.kind] ?? 9));
  }

  /**
   * Pick the best continuation along the street without unnecessary U-turns.
   * Returns a NavigationDirection or null if at a dead-end.
   */
  async pickContinuationDirection(travelHeading) {
    // 1. Prefer native spatial StepForward (continues naturally across nearby sequences).
    if (this._hasSpatial(NavigationDirection.StepForward)) {
      return NavigationDirection.StepForward;
    }

    // 2. Otherwise follow sequence edge aligned with `travelHeading`.
    let image = this.currentImage;
    if (!image) {
      try { image = await this.viewer.getImage(); } catch { return null; }
    }
    const compass = image?.compassAngle ?? travelHeading;
    const pref = walkDirection(travelHeading, compass, true);
    const preferredDir = pref === 'next' ? NavigationDirection.Next : NavigationDirection.Prev;
    if (this.sequenceEdges.length === 0 || this._hasSequence(preferredDir)) {
      return preferredDir;
    }

    // 3. Check if a spatial turn leads closer to our heading than reversing.
    let bestDir = null;
    let bestDelta = 125;
    for (const edge of this.spatialEdges) {
      const dir = edge?.data?.direction;
      if (dir === NavigationDirection.StepBackward || dir === NavigationDirection.TurnU) continue;
      if (!Number.isFinite(edge?.data?.worldMotionAzimuth)) continue;
      const b = normDeg((edge.data.worldMotionAzimuth * 180) / Math.PI);
      const delta = Math.abs(shortestAngleDelta(travelHeading, b));
      if (delta < bestDelta) {
        bestDelta = delta;
        bestDir = dir;
      }
    }
    return bestDir;
  }

  async move(direction) {
    if (this.busy || direction === null || direction === undefined) {
      return { moved: false, reason: this.busy ? 'busy' : 'end' };
    }
    this.busy = true;
    this.onEdgesChange?.(this.getSummary());
    try {
      const image = await this.viewer.moveDir(direction);
      this.currentImage = image;
      return { moved: true, direction, image };
    } catch (error) {
      const msg = error?.message ?? '';
      const reason = /cancel/i.test(msg) ? 'cancelled' : 'end';
      return { moved: false, reason, error };
    } finally {
      this.busy = false;
      this.onEdgesChange?.(this.getSummary());
    }
  }

  dispose() {
    try {
      this.viewer.off('sequenceedges', this._onSequenceEdges);
      this.viewer.off('spatialedges', this._onSpatialEdges);
      this.viewer.off('image', this._onImage);
    } catch {
      // Viewer already removed.
    }
  }
}
