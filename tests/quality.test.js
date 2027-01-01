import test from 'node:test';
import assert from 'node:assert/strict';
import { LEVELS, QualityGovernor } from '../src/quality.js';

const run = (g, ms, seconds) => { for (let t = 0; t < seconds * 1000; t += ms) g.frame(ms); };

test('quality levels tune discovery marker density and preload scale without NPCs or character settings', () => {
  assert.equal(LEVELS.length, 3);
  for (const level of LEVELS) {
    assert.equal('npcs' in level, false);
    assert.equal('shadows' in level, false);
    assert.ok(level.maxMarkers >= 4);
    assert.ok(level.preloadScale > 0 && level.preloadScale <= 1);
  }
});

test('drops quality when frames are slow and rises when fast', () => {
  const g = new QualityGovernor({ start: LEVELS.length - 1 });
  run(g, 55, 20);
  assert.ok(g.level < LEVELS.length - 1);

  const g2 = new QualityGovernor({ start: 0 });
  run(g2, 12, 60);
  assert.equal(g2.level, LEVELS.length - 1);
});

test('respects warm-up period and ignores idle tab gaps', () => {
  const g = new QualityGovernor({ start: 1, warmupMs: 2000 });
  run(g, 65, 1.4);
  assert.equal(g.level, 1);

  const g2 = new QualityGovernor({ start: 2, warmupMs: 0 });
  for (let i = 0; i < 40; i += 1) { g2.frame(16); g2.frame(3000); }
  assert.equal(g2.level, 2);
});
