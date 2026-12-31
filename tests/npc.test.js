import test from 'node:test';
import assert from 'node:assert/strict';
import { angleDiff } from '../src/geo.js';
import { Crowd, createSeededRng } from '../src/npc.js';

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
  n.mode = 'wait';
  n.timer = 5;
  const { x, y } = n;
  c.update(1, player, 0);
  assert.deepEqual([n.x, n.y], [x, y]);
});

test('deterministic RNG produces identical initial crowd layout', () => {
  const a = new Crowd({ rng: createSeededRng(99) });
  const b = new Crowd({ rng: createSeededRng(99) });
  a.setActive(6);
  b.setActive(6);
  a.update(0.01, player, 0);
  b.update(0.01, player, 0);
  for (let i = 0; i < 6; i += 1) {
    assert.equal(a.npcs[i].x, b.npcs[i].x);
    assert.equal(a.npcs[i].y, b.npcs[i].y);
    assert.equal(a.npcs[i].laneSide, b.npcs[i].laneSide);
  }
});

test('NPC opacity fades softly near horizon and close to the camera', () => {
  const c = new Crowd({ rng: seeded(13), radius: 45, horizonFadeStart: 30, cameraFadeNear: 2, cameraFadeFar: 4 });
  c.setActive(1);
  c.update(0.01, player, 0);
  const n = c.npcs[0];

  // Near horizon
  n.age = 5;
  n.x = player.x + 5;
  n.y = player.y + 40;
  c.update(0.01, player, 0, player);
  assert.ok(n.opacity < 0.6 && n.opacity > 0, `horizon opacity ${n.opacity}`);

  // Very close to camera lens
  n.x = player.x + 1;
  n.y = player.y + 0.5;
  c.update(0.01, player, 0, player);
  assert.equal(n.opacity, 0);
});

test('turning NPCs rotate heading smoothly instead of snapping instantly', () => {
  const c = new Crowd({ rng: seeded(19) });
  c.setActive(1);
  c.update(0.01, player, 0);
  const n = c.npcs[0];
  n.heading = 0;
  n.targetHeading = 180;
  n.mode = 'turn';
  n.timer = 1;
  c.update(0.05, player, 0);
  assert.ok(angleDiff(n.heading, 0) > 10 && angleDiff(n.heading, 180) > 10, `intermediate heading ${n.heading}`);
});
