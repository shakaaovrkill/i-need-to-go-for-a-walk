import test from 'node:test';
import assert from 'node:assert/strict';
import { LEVELS, QualityGovernor } from '../src/quality.js';

const run = (g, ms, seconds) => { for (let t = 0; t < seconds * 1000; t += ms) g.frame(ms); };

test('drops quality when frames are slow', () => {
  const g = new QualityGovernor({ start: 4 });
  run(g, 45, 20);
  assert.ok(g.level < 4);
});

test('rises when frames are fast, never past the top', () => {
  const g = new QualityGovernor({ start: 0 });
  run(g, 12, 60);
  assert.equal(g.level, LEVELS.length - 1);
});

test('stays put for the warm-up period', () => {
  const g = new QualityGovernor({ start: 2, warmupMs: 2000 });
  run(g, 60, 1.5);
  assert.equal(g.level, 2);
});

test('idle gaps do not count as slow frames', () => {
  const g = new QualityGovernor({ start: 3, warmupMs: 0 });
  for (let i = 0; i < 50; i += 1) { g.frame(16); g.frame(3000); }
  assert.equal(g.level, LEVELS.length - 1 > 3 ? 4 : 3);
});

test('never goes below the lowest level', () => {
  const g = new QualityGovernor({ start: 0 });
  run(g, 100, 60);
  assert.equal(g.level, 0);
});
