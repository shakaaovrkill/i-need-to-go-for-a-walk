import test from 'node:test';
import assert from 'node:assert/strict';
import { Crowd } from '../src/npc.js';

function seeded(seed = 7) {
  return () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
}
const player = { x: 100, y: 200 };

test('only active NPCs are placed', () => {
  const c = new Crowd({ rng: seeded() });
  c.setActive(4);
  c.update(0.1, player, 0);
  assert.equal(c.npcs.filter((n) => n.placed).length, 4);
});

test('NPCs start on the pavement, not on the road', () => {
  const c = new Crowd({ rng: seeded(3) });
  c.setActive(10);
  c.update(0.01, player, 0); // street runs north, so sideways = east/west
  for (const n of c.npcs) {
    const side = Math.abs(n.x - player.x);
    assert.ok(side >= 3.9 && side <= 7.1, `side ${side}`);
  }
});

test('NPCs walk along the street and never drift sideways', () => {
  const c = new Crowd({ rng: seeded(11) });
  c.setActive(6);
  c.update(0.01, player, 0);
  let checked = 0;
  for (let i = 0; i < 600; i += 1) {
    const before = c.npcs.slice(0, 6).map((n) => ({ x: n.x, y: n.y }));
    c.update(0.1, player, 0);
    c.npcs.slice(0, 6).forEach((n, k) => {
      const moved = Math.hypot(n.x - before[k].x, n.y - before[k].y);
      if (moved < 1) { // a normal step, not a re-placement
        assert.ok(Math.abs(n.x - before[k].x) < 1e-9);
        checked += 1;
      }
    });
  }
  assert.ok(checked > 1000);
});

test('an NPC that leaves the radius is reused, not created', () => {
  const c = new Crowd({ rng: seeded(5), radius: 45 });
  c.setActive(1);
  c.update(0.01, player, 0);
  const npc = c.npcs[0];
  npc.x = player.x + 500;
  c.update(0.01, player, 0);
  assert.equal(c.npcs[0], npc);
  assert.ok(Math.hypot(npc.x - player.x, npc.y - player.y) <= 45);
});

test('NPCs stay within the radius over a long walk', () => {
  const c = new Crowd({ rng: seeded(21) });
  c.setActive(10);
  for (let i = 0; i < 3000; i += 1) {
    c.update(0.1, { x: 100, y: 200 + i * 0.05 }, 0);
    for (const n of c.npcs.slice(0, 10)) {
      assert.ok(Math.hypot(n.x - 100, n.y - 200 - i * 0.05) <= 46);
    }
  }
});

test('waiting NPCs stand still', () => {
  const c = new Crowd({ rng: seeded() });
  c.setActive(1);
  c.update(0.01, player, 0);
  const n = c.npcs[0];
  n.mode = 'wait'; n.timer = 5;
  const { x, y } = n;
  c.update(1, player, 0);
  assert.deepEqual([n.x, n.y], [x, y]);
});
