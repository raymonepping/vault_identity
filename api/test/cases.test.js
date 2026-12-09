import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCases, safeSaid, CaseError } from '../lib/cases.js';
import { openStore } from '../lib/store.js';

const cases = JSON.parse(readFileSync(new URL('../../config/cases.json', import.meta.url)));
const ns = (p) => `observatory/${p}`;
const PASSWORD = 'pw-synthetic-never-stored';
const issued = { ok: true, status: 200, errors: [], requestId: 'r1', node: 'vault-1', json: { lease_id: 'database/creds/finance-readonly/abc', lease_duration: 600, renewable: true, data: { username: 'v-x', password: PASSWORD } } };

const approleDir = mkdtempSync(join(tmpdir(), 'vid-approle-'));
writeFileSync(join(approleDir, 'role_id'), 'role-id-synthetic\n');
const ENVELOPE = 'hvs.wrap-synthetic-envelope';
const SECRET_ID = 'sid-synthetic-never-stored';

// A mailbox that hands out ENVELOPE and counts what was taken.
function fakeMailbox(empty = false) {
  const taken = [];
  return {
    taken,
    counts: () => ({ door: 1, street: 1, once: 1 }),
    take(kind) {
      if (empty) throw new CaseError(409, `the mailbox has no ${kind} envelope: make up or make stage-reset refills it`);
      taken.push(kind);
      return ENVELOPE;
    },
  };
}

// Vault for the door: lookup, unwrap (once), login; anything else is `issued`.
function doorVault({ lookupPath = 'auth/approle/role/payments-batch/secret-id', loginStatuses = [200], unwrapOnce = true } = {}) {
  let unwrapped = false;
  const logins = [...loginStatuses];
  const no = (status, error) => ({ ok: false, status, errors: [error], requestId: 'rx', node: 'vault-1', json: null });
  return async (tok, method, path) => {
    if (path.endsWith('sys/wrapping/lookup')) {
      if (unwrapOnce && unwrapped) return no(400, 'wrapping token is not valid or does not exist');
      return { ok: true, status: 200, errors: [], requestId: 'rl', node: 'vault-1', json: { data: { creation_path: lookupPath, creation_ttl: 28800 } } };
    }
    if (path.endsWith('sys/wrapping/unwrap')) {
      if (unwrapOnce && unwrapped) return no(400, 'wrapping token is not valid or does not exist');
      unwrapped = true;
      return { ok: true, status: 200, errors: [], requestId: 'ru', node: 'vault-1', json: { data: { secret_id: SECRET_ID, secret_id_accessor: 'acc-synthetic', secret_id_ttl: 32400 } } };
    }
    if (path.endsWith('auth/approle/login')) {
      const st = logins.length ? logins.shift() : 400;
      return st === 200
        ? { ok: true, status: 200, errors: [], requestId: 'rg', node: 'vault-1', json: { auth: { client_token: 'batch-token', accessor: 'tok-acc', metadata: { role_name: 'payments-batch' } } } }
        : no(400, 'invalid role or secret ID');
    }
    return issued;
  };
}

function rig({ entity = 'e-noor', vault = async () => issued, mailbox = fakeMailbox() } = {}) {
  const calls = [];
  const store = openStore(':memory:');
  const pgOpts = [];
  const runner = createCases({
    cases, ns, store,
    call: async (tok, method, path, opts) => { calls.push({ tok, method, path, headers: opts?.headers, body: opts?.body }); return vault(tok, method, path, opts); },
    consoleToken: () => 'console-token',
    issuer: { mint: (c) => `jwt:${c.sub}:${c.act || ''}` },
    entityIdOf: async (name) => (name === 'noor' ? 'e-noor' : null),
    newPgClient: (o) => { pgOpts.push(o); return { on() {}, connect: async () => {}, query: async () => ({ rows: [{ entries: 6 }] }), end: async () => {} }; },
    approleDir, mailbox,
  });
  return { runner, store, calls, pgOpts, mailbox, session: { token: 'noor-token', entity } };
}

test('a run never keeps the generated password', async () => {
  const { runner, store, session } = rig();
  await runner.run(session, 6);
  const dump = JSON.stringify(store.latestRuns().map((r) => store.run(r.id))) + JSON.stringify(store.factsWhere('1 = 1'));
  assert.equal(dump.includes(PASSWORD), false);
  assert.equal(dump.includes('jwt:'), false, 'no JWT in the store either');
});

test('every Vault call carries the run correlation id and the purpose code', async () => {
  const { runner, calls, session, pgOpts } = rig();
  const run = await runner.run(session, 6);
  const c = calls.find((x) => x.path.endsWith('database/creds/finance-readonly'));
  assert.equal(c.headers['X-Correlation-Id'], run.correlation_id);
  assert.equal(c.headers['X-Observatory-Purpose'], 'monthly-reconciliation');
  assert.equal(pgOpts[0].application_name, `finance-agent:${run.correlation_id.slice(-8)}`);
});

test('a delegation is minted for Noor only while Noor is signed in', async () => {
  const { runner, session } = rig({ entity: 'e-someone-else' });
  await assert.rejects(runner.run(session, 5), (e) => e.status === 403 && /only noor/.test(e.message));
});

test('the OBO token names the subject and the actor; autonomous only the agent', async () => {
  const { runner, calls, session } = rig();
  await runner.run(session, 5);
  await runner.run(session, 3);
  assert.equal(calls[0].tok, 'jwt:noor:agent:finance-agent');
  assert.equal(calls.at(-1).tok, 'jwt:agent:ledger-agent:');
});

test('a denied request stops the case: nothing is connected', async () => {
  const { runner, session, pgOpts } = rig({ vault: async () => ({ ok: false, status: 403, errors: ['RAR_NO_MATCH: x'], json: null }) });
  const run = await runner.run(session, 8);
  assert.equal(run.outcome, 'denied');
  assert.equal(pgOpts.length, 0);
});

test('KV step answers keep the metadata and drop the value', () => {
  const s = safeSaid('noor', 'GET', 'observatory/kv/data/finance/reconciliation-api', { ok: true, status: 200, errors: [], json: { data: { data: { api_key: 'corvid-recon-demo-key-0001' }, metadata: { version: 1 } } } });
  assert.deepEqual(s.data, { metadata: { version: 1 } });
});

test('an unknown case is a 404 and one run at a time', async () => {
  const { runner, session } = rig();
  await assert.rejects(runner.run(session, 99), (e) => e.status === 404);
  const slow = rig({ vault: () => new Promise((r) => setTimeout(() => r(issued), 50)) });
  const first = slow.runner.run(slow.session, 4);
  await assert.rejects(slow.runner.run(slow.session, 4), (e) => e.status === 409);
  await first;
});

// ── The door (prompt 10) ─────────────────────────────────────────────────────
const dump = (store) => JSON.stringify(store.latestRuns().map((r) => store.run(r.id))) + JSON.stringify(store.factsWhere('1 = 1'));

test('case 11: payments-batch opens its envelope, logs in and asks with its own token', async () => {
  const { runner, calls, session, mailbox } = rig({ vault: doorVault() });
  const run = await runner.run(session, 11);
  assert.equal(run.outcome, 'allowed');
  assert.deepEqual(mailbox.taken, ['door']);
  const login = calls.find((c) => c.path.endsWith('auth/approle/login'));
  assert.deepEqual(login.body, { role_id: 'role-id-synthetic', secret_id: SECRET_ID });
  assert.equal(login.tok, null, 'a login carries no token');
  assert.equal(calls.find((c) => c.path.endsWith('sys/wrapping/unwrap')).tok, ENVELOPE, 'the envelope opens itself');
  assert.equal(calls.find((c) => c.path.endsWith('database/creds/finance-readonly')).tok, 'batch-token');
  for (const c of calls) assert.equal(c.headers['X-Correlation-Id'], run.correlation_id);
});

test('case 12: the neighbour opened the envelope; the visitor\'s inspect ends the run at the door', async () => {
  const { runner, calls, session } = rig({ vault: doorVault() });
  const run = await runner.run(session, 12);
  assert.equal(run.outcome, 'refused-at-door');
  assert.deepEqual(run.steps.map((s) => s.step), ['take', 'neighbour-unwrap', 'inspect']);
  assert.equal(run.steps[1].actor, 'the neighbour (stage step)');
  assert.match(run.steps[2].vault.errors[0], /wrapping token is not valid/);
  assert.equal(calls.some((c) => c.path.endsWith('auth/approle/login')), false);
});

test('an envelope Vault did not make for payments-batch is never opened', async () => {
  const { runner, calls, session } = rig({ vault: doorVault({ lookupPath: 'auth/approle/role/someone-else/secret-id' }) });
  const run = await runner.run(session, 11);
  assert.equal(run.outcome, 'refused-at-door');
  assert.equal(calls.some((c) => c.path.endsWith('sys/wrapping/unwrap')), false);
  assert.match(run.steps.at(-1).door, /not made on payments-batch's secret id path/);
});

test('case 14: the second login with the same secret id is refused at the door', async () => {
  const { runner, calls, session } = rig({ vault: doorVault({ loginStatuses: [200, 400] }) });
  const run = await runner.run(session, 14);
  assert.equal(run.outcome, 'refused-at-door');
  const logins = calls.filter((c) => c.path.endsWith('auth/approle/login'));
  assert.equal(logins.length, 2);
  assert.deepEqual(logins[0].body, logins[1].body);
  assert.match(run.steps.at(-1).vault.errors[0], /invalid role or secret ID/);
});

test('case 13: a refused login is an outcome, not an error', async () => {
  const { runner, session } = rig({ vault: doorVault({ loginStatuses: [400] }) });
  const run = await runner.run(session, 13);
  assert.equal(run.outcome, 'refused-at-door');
  assert.equal(run.steps.at(-1).step, 'login');
});

test('no envelope, secret id or workload token is kept anywhere', async () => {
  const { runner, store, session } = rig({ vault: doorVault({ loginStatuses: [200, 400] }) });
  await runner.run(session, 14);
  await runner.run(session, 12);
  const d = dump(store);
  for (const s of [ENVELOPE, SECRET_ID, 'batch-token', 'acc-synthetic']) assert.equal(d.includes(s), false, s);
});

test('an empty mailbox: 409 and nothing is sent to Vault or recorded', async () => {
  const { runner, store, calls, session } = rig({ vault: doorVault(), mailbox: fakeMailbox(true) });
  await assert.rejects(runner.run(session, 11), (e) => e.status === 409 && /make up or make stage-reset/.test(e.message));
  assert.equal(calls.length, 0);
  assert.equal(store.latestRuns().length, 0);
  assert.equal(runner.busy(), false);
});

test('a second click while a knock runs gets 409 before any envelope is taken', async () => {
  const slow = doorVault();
  const { runner, session, mailbox } = rig({ vault: (...a) => new Promise((r) => setTimeout(() => r(slow(...a)), 30)) });
  const first = runner.run(session, 11);
  await assert.rejects(runner.run(session, 12), (e) => e.status === 409);
  await first;
  assert.deepEqual(mailbox.taken, ['door']);
});
