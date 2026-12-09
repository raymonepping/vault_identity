import { test } from 'node:test';
import assert from 'node:assert/strict';
import { investigate, secretResponse } from '../lib/correlate.js';
import { fromAudit, fromPg } from '../lib/normalize.js';
import * as F from './fixtures/evidence.js';

let id = 0;
const facts = (...recs) => recs.map((r) => ({ id: ++id, raw_id: id, ...(({ kind, at, correlation_id = null, vault_request_id = null, lease_id = null, db_user = null, ...data }) => ({ kind, at, correlation_id, vault_request_id, lease_id, db_user, data }))(r.facts[0]) }));
const run = { correlation_id: F.CORR, started_at: '2026-11-12T08:00:00.000Z' };
const db = { secret_kind: 'leased_dynamic' };
const state = (inv, name) => inv.chain.find((l) => l.link === name).state;
const audit = (e) => fromAudit(e, 'vault-1');
const T0 = Date.parse('2026-11-12T08:00:00Z');

test('request + response share request.id: Confirmed (R1)', () => {
  const inv = investigate({ run, kase: db, facts: facts(audit(F.oboDbRequest), audit(F.oboDbResponse)), now: T0 + 1000 });
  assert.equal(state(inv, 'requested'), 'Confirmed');
  assert.equal(inv.chain[0].rule, 'R1');
  assert.equal(state(inv, 'issued'), 'Confirmed');
});

test('only a response: Partial, never Confirmed', () => {
  const inv = investigate({ run, kase: db, facts: facts(audit(F.oboDbResponse)), now: T0 });
  assert.equal(state(inv, 'requested'), 'Partial');
});

test('a connection as the generated user: Correlated (R2), with the run in application_name (R3)', () => {
  const inv = investigate({ run, kase: db, facts: facts(audit(F.oboDbRequest), audit(F.oboDbResponse), fromPg(F.pgConnect)), now: T0 + 2000 });
  const used = inv.chain.find((l) => l.link === 'used');
  assert.equal(used.state, 'Correlated');
  assert.equal(used.rule, 'R2+R3');
});

test('no connection inside the window: Partial; after it: Unmatched (R5), worded precisely', () => {
  const f = facts(audit(F.oboDbRequest), audit(F.oboDbResponse));
  assert.equal(state(investigate({ run, kase: db, facts: f, windowSeconds: 60, now: T0 + 30_000 }), 'used'), 'Partial');
  const late = investigate({ run, kase: db, facts: f, windowSeconds: 60, now: T0 + 61_000 });
  assert.equal(state(late, 'used'), 'Unmatched');
  assert.match(late.chain.find((l) => l.link === 'used').detail, /no matching connection observed in this 60 s telemetry window/);
});

test('an unreadable PostgreSQL log is Unknown, not Unmatched', () => {
  const inv = investigate({ run, kase: db, facts: facts(audit(F.oboDbRequest), audit(F.oboDbResponse)), readable: { postgres: false }, now: T0 + 120_000 });
  assert.equal(state(inv, 'used'), 'Unknown');
});

test('a connection by someone else never matches', () => {
  const other = structuredClone(F.pgConnect);
  other.user = 'v-someone-else';
  other.message = other.message.replace(F.USER, 'v-someone-else');
  const inv = investigate({ run, kase: db, facts: facts(audit(F.oboDbRequest), audit(F.oboDbResponse), fromPg(other)), now: T0 + 120_000 });
  assert.equal(state(inv, 'used'), 'Unmatched');
});

test('a denial: decided Confirmed with the code, nothing issued or used', () => {
  const r7 = { correlation_id: 'run-7-11112222', started_at: '2026-11-12T08:01:00Z' };
  const inv = investigate({ run: r7, kase: { secret_kind: 'kv_v2' }, facts: facts(audit(F.ceilingDenied)), now: T0 });
  assert.equal(state(inv, 'decided'), 'Confirmed');
  assert.equal(inv.decision.code, 'CEILING_POLICY_DENIED');
  assert.equal(state(inv, 'issued'), 'n/a');
  assert.equal(state(inv, 'used'), 'n/a');
});

test('the decision shows what Vault recorded: subject, actor, granting policies', () => {
  const inv = investigate({ run, kase: db, facts: facts(audit(F.oboDbRequest), audit(F.oboDbResponse)), now: T0 });
  assert.equal(inv.principals.subject.entity_id, F.NOOR);
  assert.equal(inv.principals.actor.name, 'finance-agent');
  assert.deepEqual(inv.decision.granting_policies, ['obs-noor', 'obs-finance-ceiling']);
  assert.equal(inv.decision.purpose, 'monthly-reconciliation');
});

test('a lease lookup that answers invalid lease after a revoke: ended, Confirmed (R4)', () => {
  const f = facts(audit(F.oboDbRequest), audit(F.oboDbResponse), fromPg(F.pgConnect));
  f.push({ id: 900, kind: 'app.event', at: '2026-11-12T08:00:03Z', correlation_id: F.CORR, data: { action: 'revoked', actor: 'console (the responder)' } });
  f.push({ id: 901, kind: 'lease.ended', at: '2026-11-12T08:00:04Z', lease_id: F.LEASE, data: { answer: 'invalid lease' } });
  f.push({ id: 902, kind: 'pg.error', at: '2026-11-12T08:00:05Z', db_user: F.USER, data: { message: 'permission denied for table ledger_entries' } });
  const inv = investigate({ run, kase: db, facts: f, now: T0 + 10_000 });
  assert.equal(state(inv, 'ended'), 'Confirmed');
  assert.match(inv.chain.at(-1).detail, /revoked by console/);
  assert.equal(inv.afterRevoke.length, 1);
  assert.match(inv.afterRevoke[0].message, /permission denied/);
});

test('a KV read without application evidence stays Partial and says why', () => {
  const kv = structuredClone(F.oboDbResponse);
  kv.request.path = 'kv/data/finance/reconciliation-api';
  kv.response = { data: { metadata: { version: 1 } } };
  const kvReq = structuredClone(F.oboDbRequest);
  kvReq.request.path = 'kv/data/finance/reconciliation-api';
  const inv = investigate({ run, kase: { secret_kind: 'kv_v2' }, facts: facts(audit(kvReq), audit(kv)), now: T0 });
  assert.equal(state(inv, 'issued'), 'Confirmed');
  assert.equal(state(inv, 'used'), 'Partial');
  assert.equal(state(inv, 'ended'), 'n/a');
});

test("a run's later revoke response does not hide its credential response", () => {
  const f = facts(audit(F.oboDbRequest), audit(F.oboDbResponse));
  f.push({ id: 950, kind: 'vault.response', at: '2026-11-12T08:00:09Z', correlation_id: F.CORR, data: { path: 'sys/leases/revoke' } });
  assert.equal(secretResponse(f, F.CORR).db_user, F.USER);
});

// ── The door (prompt 10) ─────────────────────────────────────────────────────
const workload = { flow: 'workload', secret_kind: 'leased_dynamic' };
const doorRun = (id) => ({ correlation_id: `run-${id}-00000001`, started_at: '2026-12-09T13:00:00.000Z', steps: [] });
const at = (s) => `2026-12-09T13:00:0${s}.100Z`;
const knocked = (inv) => inv.chain.find((l) => l.link === 'knocked');

test('case 11: the login is Confirmed (R1) and the old five links follow', () => {
  const r = doorRun(11);
  const inv = investigate({ run: r, kase: workload, facts: facts(...[...F.door.unwrapOk(r.correlation_id, 'u1', at(1)), ...F.door.login(r.correlation_id, 'g1', at(2))].map(audit)), now: T0 });
  assert.deepEqual(inv.chain.map((l) => l.link), ['knocked', 'requested', 'decided', 'issued', 'used', 'ended']);
  assert.equal(knocked(inv).state, 'Confirmed');
  assert.equal(knocked(inv).rule, 'R1');
  assert.equal(inv.door.knocker.name, 'payments-batch');
});

test('case 12: the neighbour opened the envelope: Correlated by the same envelope HMAC (R6), nothing past the door', () => {
  const r = doorRun(12);
  const inv = investigate({ run: r, kase: workload, facts: facts(...[...F.door.unwrapOk(r.correlation_id, 'u1', at(1)), ...F.door.refusedOnly(r.correlation_id, 'd2', at(2))].map(audit)), now: T0 });
  assert.equal(knocked(inv).state, 'Correlated');
  assert.equal(knocked(inv).rule, 'R6');
  assert.match(knocked(inv).detail, /wrapping token is not valid or does not exist/);
  for (const l of inv.chain.slice(1)) assert.deepEqual([l.state, l.detail], ['n/a', 'never got past the door']);
  assert.equal(inv.settled, true);
  assert.equal(inv.decision.outcome, 'refused-at-door');
});

test('case 14: the second login with the same secret id: Correlated (R6)', () => {
  const r = doorRun(14);
  const f = [...F.door.unwrapOk(r.correlation_id, 'u1', at(1)), ...F.door.login(r.correlation_id, 'g1', at(2)), ...F.door.login(r.correlation_id, 'g2', at(3), { ok: false, error: 'invalid credentials' })];
  const inv = investigate({ run: r, kase: workload, facts: facts(...f.map(audit)), now: T0 });
  assert.equal(knocked(inv).state, 'Correlated');
  assert.equal(knocked(inv).rule, 'R6');
  assert.equal(inv.door.attempts.length, 3);
});

test('case 13: a refusal with its reason HMACd: Confirmed (R1), the reason not invented', () => {
  const r = doorRun(13);
  const f = [...F.door.unwrapOk(r.correlation_id, 'u1', at(1)), ...F.door.login(r.correlation_id, 'g1', at(2), { ok: false, reason: 'hmac-sha256:why' })];
  const inv = investigate({ run: r, kase: workload, facts: facts(...f.map(audit)), now: T0 });
  assert.equal(knocked(inv).state, 'Confirmed');
  assert.match(knocked(inv).detail, /reason is HMAC'd/);
  assert.equal(inv.decision.outcome, 'refused-at-door');
});

test('a refused knock is named only by an earlier successful login with the same role_id HMAC (R7)', () => {
  const r = doorRun(13);
  const refused = [...F.door.unwrapOk(r.correlation_id, 'u1', at(1)), ...F.door.login(r.correlation_id, 'g1', at(2), { ok: false, reason: 'hmac-sha256:why' })];
  const alone = investigate({ run: r, kase: workload, facts: facts(...refused.map(audit)), now: T0 });
  assert.equal(alone.door.knocker.name, null);
  const earlier = F.door.login('run-11-00000009', 'g0', '2026-12-09T12:59:00.100Z')[1];
  const named = investigate({ run: r, kase: workload, facts: facts(...[earlier, ...refused].map(audit)), now: T0 });
  assert.deepEqual(named.door.knocker, { name: 'payments-batch', rule: 'R7' });
});

test('no door entries yet: Knocked is Partial and the run is not settled', () => {
  const inv = investigate({ run: doorRun(12), kase: workload, facts: [], now: T0 });
  assert.equal(knocked(inv).state, 'Partial');
  assert.equal(inv.settled, false);
});

test('a case without a door has no Knocked link', () => {
  const inv = investigate({ run, kase: db, facts: facts(audit(F.oboDbRequest), audit(F.oboDbResponse)), now: T0 });
  assert.equal(inv.chain.some((l) => l.link === 'knocked'), false);
});

test('a knock that never logs in names nobody, and says why', () => {
  const r = doorRun(12);
  const inv = investigate({ run: r, kase: workload, facts: facts(...[...F.door.unwrapOk(r.correlation_id, 'u1', at(1)), ...F.door.refusedOnly(r.correlation_id, 'd2', at(2))].map(audit)), now: T0 });
  assert.deepEqual(inv.door.knocker, { name: null, rule: null, note: 'no login: the knock never said who it was' });
  assert.match(knocked(inv).detail, /opened at 13:00:01\.100 UTC/);
});
