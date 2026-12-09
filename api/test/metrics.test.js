import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarize, createSampler } from '../lib/metrics.js';
import { metrics } from './fixtures/metrics.js';

test('summarize: requests, codes, raft, audit, tokens and the gauges', () => {
  const s = summarize(metrics());
  assert.equal(s.interval, '2026-12-09T14:54:50.000Z');
  assert.deepEqual(s.requests, { count: 4, mean_ms: 2.5 });
  assert.equal(s.logins, 1);
  assert.deepEqual(s.status, { 200: 4, 403: 2 });
  assert.deepEqual(s.raft, { commit_ms: 1.83, applies: 26 });
  assert.equal(s.audit_ms, 0.1);
  assert.deepEqual(s.tokens_created, { approle: 2, userpass: 1 });
  assert.equal(s.gauges.leases, 39);
  assert.equal(s.gauges.active, true);
  assert.equal(s.gauges.autopilot_healthy, true);
  assert.equal(s.gauges.failure_tolerance, 1);
  assert.deepEqual(s.gauges.tokens_by_policy, [{ namespace: 'observatory', policy: 'response-wrapping', n: 11 }, { namespace: 'root', policy: 'vid-ansible-platform', n: 1 }]);
  assert.deepEqual(s.gauges.entities, [{ namespace: 'observatory', n: 4 }, { namespace: 'root', n: 0 }]);
});

test('summarize: a quiet interval has zero requests, not missing ones', () => {
  const m = metrics();
  m.Samples = [];
  m.Counters = [];
  const s = summarize(m);
  assert.deepEqual(s.requests, { count: 0, mean_ms: null });
  assert.deepEqual(s.status, {});
});

test('the sampler keeps one sample per interval: the newest read of it wins', async () => {
  let reads = [metrics('2026-12-09 14:54:50 +0000 UTC', 1), metrics('2026-12-09 14:54:50 +0000 UTC', 3), metrics('2026-12-09 14:55:00 +0000 UTC', 5)];
  const sampler = createSampler({ nodes: [{ name: 'vault-1', addr: 'x' }], fetchMetrics: async () => reads.shift() });
  await sampler.poll();
  await sampler.poll();
  await sampler.poll();
  const s = sampler.series()['vault-1'];
  assert.deepEqual(s.map((x) => x.requests.count), [3, 5]);
});

test('the sampler forgets intervals older than its window', async () => {
  const ts = (min) => `2026-12-09 14:${String(min).padStart(2, '0')}:00 +0000 UTC`;
  const queue = [ts(0), ts(10), ts(20)].map((t) => metrics(t));
  const sampler = createSampler({ nodes: [{ name: 'vault-1', addr: 'x' }], fetchMetrics: async () => queue.shift(), keepMs: 15 * 60_000 });
  for (let i = 0; i < 3; i++) await sampler.poll();
  assert.deepEqual(sampler.series()['vault-1'].map((x) => x.interval), ['2026-12-09T14:10:00.000Z', '2026-12-09T14:20:00.000Z']);
});

test('an unreachable node is reported, never thrown', async () => {
  const sampler = createSampler({ nodes: [{ name: 'vault-1', addr: 'x' }, { name: 'vault-2', addr: 'y' }], fetchMetrics: async (addr) => { if (addr === 'y') throw new Error('ECONNREFUSED'); return metrics(); } });
  await sampler.poll();
  assert.equal(sampler.status()['vault-2'].reachable, false);
  assert.equal(sampler.status()['vault-1'].reachable, true);
  assert.equal(sampler.series()['vault-1'].length, 1);
});

test('the usage gauges (once a minute) are kept between their emissions', async () => {
  const quiet = metrics('2026-12-09 14:55:00 +0000 UTC');
  quiet.Gauges = quiet.Gauges.filter((g) => !/token.count.by_policy|identity.entity.count/.test(g.Name));
  const queue = [metrics('2026-12-09 14:54:50 +0000 UTC'), quiet];
  const sampler = createSampler({ nodes: [{ name: 'vault-2', addr: 'x' }], fetchMetrics: async () => queue.shift() });
  await sampler.poll();
  await sampler.poll();
  const u = sampler.usage()['vault-2'];
  assert.equal(u.interval, '2026-12-09T14:54:50.000Z');
  assert.equal(u.tokens_by_policy.length, 2);
  assert.equal(u.entities[0].n, 4);
});
