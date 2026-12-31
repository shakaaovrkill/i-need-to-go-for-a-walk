import test from 'node:test';
import assert from 'node:assert/strict';
import { WalkerAI, WalkerState } from '../src/walker-ai.js';

test('starts walking smoothly from Idle -> StartingWalk -> Walking', () => {
  const transitions = [];
  const ai = new WalkerAI({ onStateChange: ({ next }) => transitions.push(next) });
  assert.equal(ai.state, WalkerState.Idle);

  ai.startWalk();
  assert.equal(ai.state, WalkerState.StartingWalk);

  const first = ai.update(0.1);
  assert.ok(first.speedFactor > 0 && first.speedFactor < 1);

  ai.update(1.0);
  assert.equal(ai.state, WalkerState.Walking);
  assert.deepEqual(transitions, [WalkerState.StartingWalk, WalkerState.Walking]);
});

test('pause enters Idle immediately and resume transitions to WalkingAgain', () => {
  const ai = new WalkerAI();
  ai.startWalk();
  ai.update(1.0);
  assert.equal(ai.state, WalkerState.Walking);

  ai.pause();
  assert.equal(ai.state, WalkerState.Idle);
  const pausedOut = ai.update(1.0);
  assert.equal(pausedOut.speedFactor, 0);

  ai.resume();
  assert.equal(ai.state, WalkerState.WalkingAgain);
  ai.update(1.0);
  assert.equal(ai.state, WalkerState.Walking);
});

test('major intersection flow: Approaching -> WaitingForDirection -> Turning -> WalkingAgain', () => {
  const ai = new WalkerAI();
  ai.startWalk();
  ai.update(1.0);

  const info = { id: 'osm-1', label: 'Broadway & 42nd St', options: [{ kind: 'left', bearing: 270 }, { kind: 'straight', bearing: 0 }] };
  ai.approachIntersection(info);
  assert.equal(ai.state, WalkerState.ApproachingIntersection);

  const decelOut = ai.update(0.5);
  assert.ok(decelOut.speedFactor < 1 && decelOut.speedFactor > 0);

  ai.update(1.0);
  assert.equal(ai.state, WalkerState.WaitingForDirection);
  const waitOut = ai.update(0.2);
  assert.equal(waitOut.speedFactor, 0);
  assert.equal(waitOut.turnToCamera, true);

  ai.chooseDirection(info.options[0]);
  assert.equal(ai.state, WalkerState.Turning);
  const turnOut = ai.update(0.2);
  assert.equal(turnOut.chosenHeading, 270);
  assert.equal(turnOut.gesture, 'ack');

  const doneTurn = ai.update(1.0);
  assert.equal(doneTurn.wantsStep, true);
  assert.equal(ai.state, WalkerState.WalkingAgain);
});

test('pedestrian avoidance enters AvoidingPedestrian and returns cleanly to Walking', () => {
  const ai = new WalkerAI();
  ai.startWalk();
  ai.update(1.0);

  const avoid = ai.update(0.2, {
    avoidance: { situation: 'sidestep', lateralOffset: -0.68, speedFactor: 0.92, side: -1 },
  });
  assert.equal(ai.state, WalkerState.AvoidingPedestrian);
  assert.equal(avoid.lateralOffset, -0.68);
  assert.equal(avoid.speedFactor, 0.92);

  ai.update(0.2, {
    avoidance: { situation: 'none', lateralOffset: 0, speedFactor: 1.0, side: 0 },
  });
  assert.equal(ai.state, WalkerState.Walking);
});

test('very close pedestrian triggers BriefInteraction wave then resumes walking', () => {
  const ai = new WalkerAI();
  ai.startWalk();
  ai.update(1.0);

  const out = ai.update(0.1, {
    avoidance: { situation: 'brief_interaction', lateralOffset: 0.65, speedFactor: 0, side: 1 },
  });
  assert.equal(ai.state, WalkerState.BriefInteraction);
  assert.equal(out.speedFactor, 0);
  assert.equal(out.gesture, 'wave');

  ai.update(2.0, {
    avoidance: { situation: 'none', lateralOffset: 0, speedFactor: 1, side: 0 },
  });
  assert.equal(ai.state, WalkerState.WalkingAgain);
});
