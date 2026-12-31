// Frame-rate independent physical locomotion model for the companion character.
// Pure math (zero DOM / Three.js imports) so physics are deterministically unit-tested.
// Coordinates: metres, +x = east, +y = north, +z = up. Bearing: deg clockwise from North.
// Stride phase advances STRICTLY from real ground distance travelled, eliminating foot sliding.
import { axes, bearingBetween, damp, normDeg, rotateToward, angleDiff } from './geo.js';

const MAX_SUBSTEP = 0.02; // seconds (ensures identical motion at 30, 60, 120+ fps)

export class WalkerPhysics {
  constructor({
    x = 0,
    y = 0,
    heading = 0,
    maxSpeed = 1.08,
    accel = 1.15,
    decel = 1.55,
    turnRateDeg = 118,
    strideLength = 1.38,
    maxLateralOffset = 1.25,
  } = {}) {
    this.x = x;
    this.y = y;
    this.z = 0; // feet grounded flush at street plane z = 0
    this.vx = 0;
    this.vy = 0;
    this.speed = 0;
    this.heading = normDeg(heading);
    this.targetHeading = normDeg(heading);
    this.angularVelocity = 0; // deg/s (drives subtle body lean during turns)
    this.maxSpeed = maxSpeed;
    this.accel = accel;
    this.decel = decel;
    this.turnRateDeg = turnRateDeg;
    this.strideLength = strideLength;
    this.maxLateralOffset = maxLateralOffset;

    this.distanceTravelled = 0;
    this.stridePhase = 0; // cycles (1.0 = full 2-step cycle)
    this.lateralOffset = 0;
    this.targetLateralOffset = 0;
    this.targetSpeedFactor = 1.0; // 0 = stop, 1 = cruise speed
    this.goal = { x, y };
    this.moving = false;
  }

  /** Place immediately (initial spawn only — never during continuous walking). */
  setPose(x, y, heading) {
    this.x = x;
    this.y = y;
    this.goal = { x, y };
    this.vx = 0;
    this.vy = 0;
    this.speed = 0;
    this.heading = normDeg(heading);
    this.targetHeading = normDeg(heading);
    this.angularVelocity = 0;
    this.lateralOffset = 0;
    this.targetLateralOffset = 0;
    this.moving = false;
  }

  setGoal(x, y) {
    this.goal.x = x;
    this.goal.y = y;
  }

  setDesiredSpeedFactor(factor) {
    this.targetSpeedFactor = Math.max(0, Math.min(1.2, factor));
  }

  setLateralOffset(metres) {
    this.targetLateralOffset = Math.max(
      -this.maxLateralOffset,
      Math.min(this.maxLateralOffset, metres),
    );
  }

  setTargetHeading(bearingDeg) {
    this.targetHeading = normDeg(bearingDeg);
  }

  /** Advance physics by `dt` seconds using fixed sub-steps for exact FPS independence. */
  step(dt) {
    let remaining = Math.min(Math.max(0, dt), 0.25);
    while (remaining > 1e-6) {
      const h = Math.min(remaining, MAX_SUBSTEP);
      this._integrate(h);
      remaining -= h;
    }
  }

  _integrate(dt) {
    // Compute gentle lateral avoidance vector perpendicular to targetHeading.
    this.lateralOffset = damp(this.lateralOffset, this.targetLateralOffset, 3.2, dt);
    const { rx, ry } = axes(this.targetHeading);
    const effGoalX = this.goal.x + rx * this.lateralOffset;
    const effGoalY = this.goal.y + ry * this.lateralOffset;

    const dx = effGoalX - this.x;
    const dy = effGoalY - this.y;
    const dist = Math.hypot(dx, dy);

    // Determine target speed smoothly: slows gracefully as approaching goal or turning sharply.
    let desiredSpeed = 0;
    if (dist > 0.06 && this.targetSpeedFactor > 0.01) {
      const moveHeading = bearingBetween({ x: 0, y: 0 }, { x: dx, y: dy });
      this.targetHeading = moveHeading;
      // Reduce speed slightly during larger heading changes for realistic cornering.
      const turnMismatch = angleDiff(this.heading, moveHeading);
      const turnSlow = turnMismatch > 55 ? 0.55 : turnMismatch > 25 ? 0.8 : 1.0;
      // Smooth arrival ramp inside last 1.6 m so he never slams to a halt.
      const arrivalScale = dist < 1.6 ? Math.max(0.28, dist / 1.6) : 1.0;
      desiredSpeed = this.maxSpeed * this.targetSpeedFactor * turnSlow * arrivalScale;
    }

    // Apply physical acceleration / deceleration limit.
    if (desiredSpeed > this.speed) {
      this.speed = Math.min(desiredSpeed, this.speed + this.accel * dt);
    } else {
      this.speed = Math.max(desiredSpeed, this.speed - this.decel * dt);
    }

    // Smooth shortest-arc rotation with tracked angular velocity (for subtle banking/turn anticipation).
    const prevHeading = this.heading;
    this.heading = rotateToward(this.heading, this.targetHeading, this.turnRateDeg * dt);
    const rawDelta = ((this.heading - prevHeading + 540) % 360) - 180;
    this.angularVelocity = damp(this.angularVelocity, rawDelta / Math.max(dt, 1e-4), 8.0, dt);

    // Integrate horizontal displacement strictly along goal direction.
    if (this.speed > 0.01 && dist > 0.01) {
      const maxMove = Math.min(dist, this.speed * dt);
      const ux = dx / dist;
      const uy = dy / dist;
      this.vx = ux * (maxMove / dt);
      this.vy = uy * (maxMove / dt);
      this.x += ux * maxMove;
      this.y += uy * maxMove;
      this.distanceTravelled += maxMove;
      this.stridePhase += maxMove / this.strideLength;
    } else {
      this.vx = 0;
      this.vy = 0;
    }

    this.moving = this.speed > 0.08;
  }

  /** Normalized walking blend weight (0 = idle, 1 = full cruise walk). */
  get walkWeight() {
    return Math.max(0, Math.min(1, this.speed / Math.max(0.1, this.maxSpeed)));
  }

  /** Playback speed ratio matched to actual ground speed. */
  get strideRate() {
    return Math.max(0.0, Math.min(1.35, this.speed / Math.max(0.1, this.maxSpeed)));
  }

  get distanceToGoal() {
    return Math.hypot(this.goal.x - this.x, this.goal.y - this.y);
  }
}
