import test from 'node:test';
import assert from 'node:assert/strict';
import { StartupController } from '../src/startup.js';

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

test('blocks duplicate concurrent launches while startup is in flight', async () => {
  let teardowns = 0;
  let starts = 0;
  const firstTask = deferred();

  const sc = new StartupController({
    onTeardown: () => { teardowns += 1; },
    onStart: () => { starts += 1; },
  });

  const p1 = sc.run({ name: 'Times Square' }, () => firstTask.promise);
  const p2 = await sc.run({ name: 'Times Square' }, () => Promise.resolve('dup'));

  assert.equal(p2.started, false);
  assert.equal(p2.reason, 'in-flight');
  assert.equal(teardowns, 1);

  firstTask.resolve('ok');
  const r1 = await p1;
  assert.equal(r1.started, true);
  assert.equal(starts, 1);
});

test('retry resets in-flight state, invalidates stale run, and succeeds cleanly', async () => {
  const events = [];
  const stale = deferred();
  const sc = new StartupController({
    onTeardown: () => events.push('teardown'),
    onLoading: (loc) => events.push(`loading:${loc.name}`),
    onStart: (res) => events.push(`start:${res}`),
    onError: (err) => events.push(`error:${err.message}`),
  });

  const p1 = sc.run({ name: 'Attempt 1' }, () => stale.promise);
  const r2 = await sc.retry({ name: 'Attempt 2' }, async () => 'fresh-viewer');
  assert.equal(r2.started, true);
  assert.equal(r2.result, 'fresh-viewer');

  stale.resolve('stale-viewer');
  const r1 = await p1;
  assert.equal(r1.started, false);
  assert.equal(r1.reason, 'stale');
  assert.equal(events.filter((e) => e.startsWith('start:')).length, 1);
  assert.ok(events.includes('start:fresh-viewer'));
});

test('failed launch tears down cleanly and notifies error handler', async () => {
  let teardowns = 0;
  let reportedError = null;
  const sc = new StartupController({
    onTeardown: () => { teardowns += 1; },
    onError: (err) => { reportedError = err; },
  });

  const res = await sc.run({ name: 'Broken' }, async () => {
    throw new Error('network down');
  });

  assert.equal(res.started, false);
  assert.equal(res.reason, 'error');
  assert.equal(teardowns, 2); // pre-start + failure cleanup
  assert.equal(reportedError?.message, 'network down');
  assert.equal(sc.inFlight, false);
});
