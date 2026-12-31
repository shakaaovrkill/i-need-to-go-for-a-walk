import test from 'node:test';
import assert from 'node:assert/strict';
import { WalkerPhysics } from '../src/physics.js';

function simulate(fps, seconds) {
  const p = new WalkerPhysics({ x: 0, y: 0, heading: 0, maxSpeed: 1.08, accel: 1.15, decel: 1.55, strideLength: 1.38 });
  p.setGoal(0, 20);
  const dt = 1 / fps;
  const steps = Math.round(seconds * fps);
  for (let i = 0; i < steps; i += 1) p.step(dt);
  return p;
}

test('accelerates smoothly and respects relaxed cruise speed cap', () => {
  const p = new WalkerPhysics({ x: 0, y: 0, heading: 0, maxSpeed: 1.08, accel: 1.15 });
  p.setGoal(0, 25);
  p.step(0.2);
  assert.ok(p.speed > 0 && p.speed < 0.35);
  for (let i = 0; i < 120; i += 1) p.step(1 / 60);
  assert.ok(Math.abs(p.speed - 1.08) < 0.02);
  assert.ok(p.walkWeight > 0.98 && p.walkWeight <= 1.0);
});

test('decelerates smoothly to a stop when speed factor drops to zero', () => {
  const p = simulate(60, 2.5);
  const peakSpeed = p.speed;
  assert.ok(peakSpeed > 0.9);
  p.setDesiredSpeedFactor(0);
  p.step(0.2);
  assert.ok(p.speed < peakSpeed && p.speed > 0);
  for (let i = 0; i < 120; i += 1) p.step(1 / 60);
  assert.equal(p.speed, 0);
  assert.equal(p.moving, false);
});

test('movement is frame-rate independent across 30, 60, and 120 FPS', () => {
  const p30 = simulate(30, 4.0);
  const p60 = simulate(60, 4.0);
  const p120 = simulate(120, 4.0);

  assert.ok(Math.abs(p30.y - p60.y) < 0.05);
  assert.ok(Math.abs(p60.y - p120.y) < 0.05);
  assert.ok(Math.abs(p30.stridePhase - p120.stridePhase) < 0.04);
});

test('stridePhase advances strictly from ground distance travelled (no foot sliding)', () => {
  const p = simulate(60, 5.0);
  assert.ok(p.distanceTravelled > 3.0);
  const expectedPhase = p.distanceTravelled / p.strideLength;
  assert.ok(Math.abs(p.stridePhase - expectedPhase) < 1e-9);

  // When paused in place, stridePhase does not advance.
  const frozenPhase = p.stridePhase;
  p.setDesiredSpeedFactor(0);
  for (let i = 0; i < 120; i += 1) p.step(1 / 60);
  const phaseAfterStop = p.stridePhase;
  for (let i = 0; i < 120; i += 1) p.step(1 / 60);
  assert.equal(p.stridePhase, phaseAfterStop);
  assert.ok(phaseAfterStop >= frozenPhase);
});

test('turns smoothly across 0/360 north boundary without snapping', () => {
  const p = new WalkerPhysics({ x: 0, y: 0, heading: 350, turnRateDeg: 100 });
  p.setGoal(4, 15); // bearing slightly east of north (~15 deg)
  p.step(0.1);
  assert.ok(p.heading > 350 || p.heading < 15);
  assert.ok(p.angularVelocity > 0);
  for (let i = 0; i < 60; i += 1) p.step(1 / 60);
  assert.ok(p.heading > 0 && p.heading < 30);
});

test('clamps lateral avoidance offset cleanly within configured maximum', () => {
  const p = new WalkerPhysics({ maxLateralOffset: 1.25 });
  p.setLateralOffset(5.0);
  assert.equal(p.targetLateralOffset, 1.25);
  p.setLateralOffset(-4.0);
  assert.equal(p.targetLateralOffset, -1.25);
});
