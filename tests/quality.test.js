import test from 'node:test';
import assert from 'node:assert/strict';
import { LEVELS, QualityGovernor } from '../src/quality.js';

const run = (g, ms, seconds) => { for (let t = 0; t < seconds * 1000; t += ms) g.frame(ms); };

test('quality levels tune companion polish and pedestrian detection with no NPC counts', () => {
  assert.equal(LEVELS.length, 3);
  assert.deepEqual(LEVELS.map((l) => l.name), ['Battery', 'Balanced', 'High']);
  for (const level of LEVELS) {
    assert.equal('npcs' in level, false);
    assert.equal('shadows' in level, true);
    assert.equal('pedestrianDetection' in level, true);
  }
});

test('drops quality when frames are slow', () => {
  const g = new QualityGovernor({ start: LEVELS.length - 1 });
  run(g, 50, 20);
  assert.ok(g.level < LEVELS.length - 1);
});

test('rises when frames are fast, never past the top', () => {
  const g = new QualityGovernor({ start: 0 });
  run(g, 12, 60);
  assert.equal(g.level, LEVELS.length - 1);
});

test('stays put for the warm-up period', () => {
  const g = new QualityGovernor({ start: 1, warmupMs: 2000 });
  run(g, 60, 1.5);
  assert.equal(g.level, 1);
});

test('idle gaps do not count as slow frames', () => {
  const g = new QualityGovernor({ start: 2, warmupMs: 0 });
  for (let i = 0; i < 50; i += 1) { g.frame(16); g.frame(3000); }
  assert.equal(g.level, 2);
});

test('never goes below the lowest level', () => {
  const g = new QualityGovernor({ start: 0 });
  run(g, 100, 60);
  assert.equal(g.level, 0);
});
