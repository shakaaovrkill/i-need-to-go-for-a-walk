// MapillaryJS 4.1.2 navigation and edge-awareness layer.
// Uses only verified MapillaryJS APIs: sequenceedges, spatialedges, moveDir, getImage, getPointOfView.
// Does not invent fake continuity where no photo exists.
import { NavigationDirection } from 'mapillary-js';
import { walkDirection } from './geo.js';

export class NavigationController {
  constructor(viewer, { onStateChange } = {}) {
    this.viewer = viewer;
    this.onStateChange = onStateChange;
    this.sequenceEdges = [];
    this.spatialEdges = [];
    this.busy = false;
    this.currentImage = null;

    this.state = {
      canForward: true,
      canBack: true,
      canLeft: false,
      canRight: false,
      hasSequenceNext: false,
      hasSequencePrev: false,
      isPano: false,
      busy: false,
      edgeCount: 0,
      lastError: null,
    };

    this._onSequenceEdges = (e) => {
      this.sequenceEdges = e?.status?.edges ?? [];
      this._recompute();
    };
    this._onSpatialEdges = (e) => {
      this.spatialEdges = e?.status?.edges ?? [];
      this._recompute();
    };
    this._onImage = (e) => {
      this.currentImage = e?.image ?? null;
      this._recompute();
    };

    viewer.on('sequenceedges', this._onSequenceEdges);
    viewer.on('spatialedges', this._onSpatialEdges);
    viewer.on('image', this._onImage);
  }

  _hasSpatial(dir) {
    return this.spatialEdges.some((edge) => edge?.data?.direction === dir);
  }

  _hasSequence(dir) {
    return this.sequenceEdges.some((edge) => edge?.data?.direction === dir);
  }

  _recompute() {
    const hasSeqNext = this._hasSequence(NavigationDirection.Next);
    const hasSeqPrev = this._hasSequence(NavigationDirection.Prev);
    const hasSpFwd = this._hasSpatial(NavigationDirection.StepForward);
    const hasSpBack = this._hasSpatial(NavigationDirection.StepBackward);
    const hasLeft = this._hasSpatial(NavigationDirection.TurnLeft)
      || this._hasSpatial(NavigationDirection.StepLeft);
    const hasRight = this._hasSpatial(NavigationDirection.TurnRight)
      || this._hasSpatial(NavigationDirection.StepRight);

    // If edge events haven't fired yet, allow trying forward/back along the sequence.
    const seqLoaded = this.sequenceEdges.length > 0 || this.spatialEdges.length > 0;
    this.state = {
      canForward: seqLoaded ? (hasSeqNext || hasSeqPrev || hasSpFwd) : true,
      canBack: seqLoaded ? (hasSeqNext || hasSeqPrev || hasSpBack) : true,
      canLeft: hasLeft,
      canRight: hasRight,
      hasSequenceNext: hasSeqNext,
      hasSequencePrev: hasSeqPrev,
      isPano: this.currentImage?.cameraType === 'spherical',
      busy: this.busy,
      edgeCount: this.sequenceEdges.length + this.spatialEdges.length,
      lastError: this.state.lastError,
    };
    this.onStateChange?.(this.state);
  }

  async _resolveDirection(action) {
    if (action === 'left') {
      if (this._hasSpatial(NavigationDirection.TurnLeft)) return NavigationDirection.TurnLeft;
      if (this._hasSpatial(NavigationDirection.StepLeft)) return NavigationDirection.StepLeft;
      return null;
    }
    if (action === 'right') {
      if (this._hasSpatial(NavigationDirection.TurnRight)) return NavigationDirection.TurnRight;
      if (this._hasSpatial(NavigationDirection.StepRight)) return NavigationDirection.StepRight;
      return null;
    }

    const forward = action === 'forward';
    // Prefer native spatial forward/back if available (preserves view direction nicely at junctions).
    if (forward && this._hasSpatial(NavigationDirection.StepForward)) {
      return NavigationDirection.StepForward;
    }
    if (!forward && this._hasSpatial(NavigationDirection.StepBackward)) {
      return NavigationDirection.StepBackward;
    }

    const [pov, image] = await Promise.all([
      this.viewer.getPointOfView(),
      this.viewer.getImage(),
    ]);
    const dir = walkDirection(pov.bearing, image.compassAngle, forward);
    return dir === 'next' ? NavigationDirection.Next : NavigationDirection.Prev;
  }

  /**
   * Step in a direction: 'forward' | 'back' | 'left' | 'right'.
   * Returns { moved: boolean, direction, pov, image, reason? }.
   */
  async step(action) {
    if (this.busy) return { moved: false, reason: 'busy' };
    this.busy = true;
    this.state = { ...this.state, busy: true, lastError: null };
    this.onStateChange?.(this.state);

    try {
      const povBefore = await this.viewer.getPointOfView();
      const targetDir = await this._resolveDirection(action);
      if (targetDir === null) {
        return { moved: false, reason: 'unavailable' };
      }

      const image = await this.viewer.moveDir(targetDir);
      this.currentImage = image;
      this.state = { ...this.state, lastError: null };
      return { moved: true, direction: targetDir, pov: povBefore, image };
    } catch (error) {
      const msg = error?.message ?? '';
      // MapillaryJS throws CancelMapillaryError if another move started concurrently.
      const reason = /cancel/i.test(msg) ? 'cancelled' : 'end';
      this.state = { ...this.state, lastError: reason === 'end' ? 'No imagery that way.' : null };
      return { moved: false, reason, error };
    } finally {
      this.busy = false;
      this._recompute();
    }
  }

  dispose() {
    try {
      this.viewer.off('sequenceedges', this._onSequenceEdges);
      this.viewer.off('spatialedges', this._onSpatialEdges);
      this.viewer.off('image', this._onImage);
    } catch {
      // Viewer may already be removed.
    }
  }
}
