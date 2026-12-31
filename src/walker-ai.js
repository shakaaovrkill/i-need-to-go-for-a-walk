// Pure autonomous companion state machine (zero DOM / Three.js imports).
// States match the guided-exploration experience:
//   Idle, StartingWalk, Walking, ApproachingIntersection, WaitingForDirection,
//   Turning, WalkingAgain, AvoidingPedestrian, BriefInteraction.

export const WalkerState = Object.freeze({
  Idle: 'Idle',
  StartingWalk: 'StartingWalk',
  Walking: 'Walking',
  ApproachingIntersection: 'ApproachingIntersection',
  WaitingForDirection: 'WaitingForDirection',
  Turning: 'Turning',
  WalkingAgain: 'WalkingAgain',
  AvoidingPedestrian: 'AvoidingPedestrian',
  BriefInteraction: 'BriefInteraction',
});

export class WalkerAI {
  constructor({ onStateChange } = {}) {
    this.state = WalkerState.Idle;
    this.timer = 0;
    this.paused = false;
    this.lookTimer = 6.5;
    this.lookingAround = false;
    this.pendingChoice = null; // { kind, label, bearing, action }
    this.intersection = null; // { id, label, options }
    this.avoidSide = 0;
    this.gesture = null; // null | 'look' | 'wave' | 'ack'
    this.onStateChange = onStateChange;
    this.lastSpeedFactor = 0;
    this.lastLateralOffset = 0;
    this.wantsStep = false;
    this.stepTimer = 0;
  }

  transition(next, extra = {}) {
    if (this.state === next && !extra.force) return;
    const prev = this.state;
    this.state = next;
    this.timer = 0;
    if (next === WalkerState.BriefInteraction || next === WalkerState.Turning) {
      this.gesture = next === WalkerState.BriefInteraction ? 'wave' : 'ack';
    } else if (next === WalkerState.WaitingForDirection) {
      this.gesture = 'wave';
    } else if (next !== WalkerState.Walking && next !== WalkerState.WalkingAgain) {
      this.gesture = null;
    }
    this.onStateChange?.({ prev, next, intersection: this.intersection, choice: this.pendingChoice });
  }

  startWalk() {
    this.paused = false;
    this.stepTimer = 1.6;
    this.transition(WalkerState.StartingWalk);
  }

  pause() {
    this.paused = true;
    this.transition(WalkerState.Idle);
  }

  resume() {
    if (!this.paused && this.state !== WalkerState.Idle) return;
    this.paused = false;
    if (this.state === WalkerState.WaitingForDirection) return;
    this.transition(WalkerState.WalkingAgain);
  }

  /** Enter the major-intersection decision sequence (called once per genuine junction). */
  approachIntersection(intersectionInfo) {
    if (this.state === WalkerState.WaitingForDirection || this.state === WalkerState.ApproachingIntersection) {
      return;
    }
    this.intersection = intersectionInfo;
    this.pendingChoice = null;
    this.transition(WalkerState.ApproachingIntersection);
  }

  /** Player chose one of the supported directions at the intersection. */
  chooseDirection(option) {
    if (!option) return;
    this.pendingChoice = option;
    this.paused = false;
    this.transition(WalkerState.Turning);
  }

  /**
   * Advance the autonomous state machine by `dt` seconds.
   * Returns control targets `{ speedFactor, lateralOffset, gesture, wantsStep, turnToCamera, chosenHeading }`.
   */
  update(dt, {
    stepIntervalSec = 4.2,
    avoidance = null,
    isStepBusy = false,
    allowLookAround = true,
  } = {}) {
    this.timer += dt;
    this.wantsStep = false;
    let speedFactor = 0;
    let lateralOffset = 0;
    let turnToCamera = false;
    let chosenHeading = null;

    if (this.paused) {
      this.state = WalkerState.Idle;
      this.gesture = null;
      this.lastSpeedFactor = 0;
      this.lastLateralOffset = 0;
      return { speedFactor: 0, lateralOffset: 0, gesture: null, wantsStep: false, turnToCamera: false, chosenHeading: null };
    }

    switch (this.state) {
      case WalkerState.Idle:
        speedFactor = 0;
        break;

      case WalkerState.StartingWalk:
        speedFactor = Math.min(1, 0.35 + (this.timer / 0.9) * 0.65);
        if (this.timer >= 0.9) {
          this.transition(WalkerState.Walking);
        }
        break;

      case WalkerState.ApproachingIntersection:
        // Gently decelerate over ~1.4 seconds before pausing to check with the player.
        speedFactor = Math.max(0, 1 - this.timer / 1.35);
        if (this.timer >= 1.35) {
          this.transition(WalkerState.WaitingForDirection);
        }
        break;

      case WalkerState.WaitingForDirection:
        speedFactor = 0;
        turnToCamera = true;
        this.gesture = this.timer < 1.2 ? 'wave' : null;
        break;

      case WalkerState.Turning:
        speedFactor = 0.25;
        chosenHeading = this.pendingChoice?.bearing ?? null;
        this.gesture = this.timer < 0.7 ? 'ack' : null;
        if (this.timer >= 0.95) {
          this.wantsStep = true;
          this.intersection = null;
          this.transition(WalkerState.WalkingAgain);
        }
        break;

      case WalkerState.WalkingAgain:
        speedFactor = Math.min(1, 0.4 + (this.timer / 0.85) * 0.6);
        this.stepTimer -= dt;
        if (this.timer >= 0.9) {
          this.transition(WalkerState.Walking);
        }
        break;

      case WalkerState.BriefInteraction:
        speedFactor = 0;
        lateralOffset = avoidance?.lateralOffset ?? this.lastLateralOffset;
        this.gesture = 'wave';
        if (this.timer >= 1.8) {
          this.gesture = null;
          this.transition(WalkerState.WalkingAgain);
        }
        break;

      case WalkerState.AvoidingPedestrian:
        if (!avoidance || avoidance.situation === 'none') {
          this.avoidSide = 0;
          this.transition(WalkerState.Walking);
          speedFactor = 1.0;
          lateralOffset = 0;
        } else if (avoidance.situation === 'brief_interaction') {
          this.avoidSide = avoidance.side;
          this.transition(WalkerState.BriefInteraction);
          speedFactor = 0;
          lateralOffset = avoidance.lateralOffset;
        } else {
          this.avoidSide = avoidance.side;
          speedFactor = avoidance.speedFactor;
          lateralOffset = avoidance.lateralOffset;
        }
        this._tickStepClock(dt, stepIntervalSec, isStepBusy);
        break;

      case WalkerState.Walking:
      default:
        // Check pedestrian awareness if provided.
        if (avoidance && avoidance.situation === 'brief_interaction') {
          this.avoidSide = avoidance.side;
          this.transition(WalkerState.BriefInteraction);
          speedFactor = 0;
          lateralOffset = avoidance.lateralOffset;
          break;
        }
        if (avoidance && (avoidance.situation === 'sidestep' || avoidance.situation === 'slow_pass')) {
          this.avoidSide = avoidance.side;
          this.transition(WalkerState.AvoidingPedestrian);
          speedFactor = avoidance.speedFactor;
          lateralOffset = avoidance.lateralOffset;
          break;
        }

        this.avoidSide = 0;
        speedFactor = 1.0;
        lateralOffset = 0;

        // Subtle periodic look-around glance (never interrupts walking).
        if (allowLookAround) {
          this.lookTimer -= dt;
          if (this.lookTimer <= 0) {
            this.lookingAround = !this.lookingAround;
            this.gesture = this.lookingAround ? 'look' : null;
            this.lookTimer = this.lookingAround ? 2.4 : 7.5;
          }
        } else {
          this.gesture = null;
        }

        this._tickStepClock(dt, stepIntervalSec, isStepBusy);
        break;
    }

    this.lastSpeedFactor = speedFactor;
    this.lastLateralOffset = lateralOffset;
    return {
      speedFactor,
      lateralOffset,
      gesture: this.gesture,
      wantsStep: this.wantsStep,
      turnToCamera,
      chosenHeading,
    };
  }

  _tickStepClock(dt, interval, isBusy) {
    if (isBusy) return;
    this.stepTimer -= dt;
    if (this.stepTimer <= 0) {
      this.wantsStep = true;
      this.stepTimer = interval;
    }
  }
}
