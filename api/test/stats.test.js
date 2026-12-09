import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evidenceStats, bucketMs } from '../lib/stats.js';

const T = Date.parse('2026-12-09T14:00:00Z');
const at = (min) => new Date(T + min * 60_000).toISOString();
const input = () => ({
  now: T + 30 * 60_000,
  windowSeconds: 60,
  answers: [
    { at: at(1), outcome: 'allowed', who: 'noor', flow: 'human' },
    { at: at(2), outcome: 'denied', reason: 'CEILING_POLICY_DENIED', who: 'finance-agent for noor', flow: 'agent_obo' },
    { at: at(2), outcome: 'denied', reason: 'RAR_NO_MATCH', who: 'finance-agent for noor', flow: 'agent_obo' },
    { at: at(20), outcome: 'refused', reason: 'wrapping token is not valid or does not exist', who: 'payments-batch (AppRole)', flow: 'workload' },
  ],
  runs: [
    { case_id: 1, title: 'one', outcome: 'allowed' },
    { case_id: 7, title: 'seven', outcome: 'denied' },
    { case_id: 12, title: 'twelve', outcome: 'refused-at-door' },
    { case_id: 12, title: 'twelve', outcome: 'refused-at-door' },
  ],
  invs: [
    { chain: [{ link: 'requested', state: 'Confirmed' }, { link: 'used', state: 'Partial' }], door: null },
    { chain: [{ link: 'knocked', state: 'Correlated' }, { link: 'requested', state: 'n/a' }], door: { attempts: [{ op: 'unwrap', ok: true }, { op: 'lookup', ok: false }] } },
  ],
  credentials: [
    { at: at(1), sessions: 1, ended: true },
    { at: at(2), sessions: 0, ended: false },
    { at: at(29.5), sessions: 0, ended: false },
  ],
  mailbox: { have: { door: 5, street: 2, once: 1 }, want: { door: 6, street: 2, once: 2 } },
});

test('the tiles count what the store holds', () => {
  assert.deepEqual(evidenceStats(input()).tiles, { runs: 4, decisions: 4, refusals: 3, issued: 3, used: 1, knocks: 2 });
});

test('answers over time: buckets that cover the span, outcomes per bucket', () => {
  const s = evidenceStats(input()).answers;
  assert.equal(s.bucket_ms, 60_000);
  const first = s.buckets.find((b) => b.start === at(1));
  assert.deepEqual([first.allowed, first.refused, first.denied], [1, 0, 0]);
  assert.equal(s.buckets.find((b) => b.start === at(2)).denied, 2);
  assert.equal(s.buckets.find((b) => b.start === at(20)).refused, 1);
  assert.ok(s.buckets.length <= 30);
});

test('bucket size grows with the span, never more than 30 buckets', () => {
  assert.equal(bucketMs(10 * 60_000), 60_000);
  assert.equal(bucketMs(2 * 3_600_000), 5 * 60_000);
  assert.equal(bucketMs(3 * 86_400_000), 6 * 3_600_000);
});

test('who asked and why Vault said no', () => {
  const s = evidenceStats(input());
  assert.deepEqual(s.askers.find((a) => a.who === 'finance-agent for noor'), { who: 'finance-agent for noor', flow: 'agent_obo', allowed: 0, refused: 0, denied: 2 });
  assert.deepEqual(s.reasons.map((r) => [r.reason, r.n]), [['CEILING_POLICY_DENIED', 1], ['RAR_NO_MATCH', 1], ['wrapping token is not valid or does not exist', 1]]);
});

test('credentials: used, unused after the window, still inside it; active and ended', () => {
  assert.deepEqual(evidenceStats(input()).credentials, { issued: 3, used: 1, unused: 1, waiting: 1, active: 2, ended: 1 });
});

test('evidence strength per link counts each state, n/a apart', () => {
  const links = evidenceStats(input()).links;
  assert.deepEqual(links.find((l) => l.link === 'requested'), { link: 'requested', Confirmed: 1, Correlated: 0, Partial: 0, Unmatched: 0, Unknown: 0, na: 1 });
  assert.equal(links.find((l) => l.link === 'knocked').Correlated, 1);
  assert.deepEqual(links.map((l) => l.link), ['knocked', 'requested', 'used']);
});

test('the door: opened and shut per step, the mailbox against its target', () => {
  const d = evidenceStats(input()).door;
  assert.deepEqual(d.steps, [{ op: 'lookup', opened: 0, shut: 1 }, { op: 'unwrap', opened: 1, shut: 0 }]);
  assert.deepEqual(d.mailbox, [{ kind: 'door', have: 5, want: 6 }, { kind: 'street', have: 2, want: 2 }, { kind: 'once', have: 1, want: 2 }]);
});

test('runs per case, by outcome', () => {
  assert.deepEqual(evidenceStats(input()).runs_by_case.find((r) => r.case_id === 12), { case_id: 12, title: 'twelve', allowed: 0, refused: 2, denied: 0, other: 0 });
});

test('an empty store gives zeros and empty lists, no NaN', () => {
  const s = evidenceStats({ now: T, windowSeconds: 60, answers: [], runs: [], invs: [], credentials: [], mailbox: { have: {}, want: {} } });
  assert.deepEqual(s.tiles, { runs: 0, decisions: 0, refusals: 0, issued: 0, used: 0, knocks: 0 });
  assert.deepEqual(s.answers.buckets, []);
  assert.equal(JSON.stringify(s).includes('NaN'), false);
});
