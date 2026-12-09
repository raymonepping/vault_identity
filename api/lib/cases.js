// lib/cases.js: runs one case of config/cases.json with the principal's own
// credential (D11) and records what each step got back, minus secrets. The
// evidence comes from the collector, not from here: this file only acts.
//   human            Noor's session token (her userpass login)
//   agent_autonomous a JWT from the lab issuer, sub = the agent
//   agent_obo        a delegation JWT, sub = noor, act.sub = the agent; only
//                    while Noor herself is signed in (her entity, checked)
//   workload         knocks (prompt 10): takes an envelope from the mailbox
//                    Ansible fills, inspects it, opens it, and logs in with
//                    AppRole; the secret id lives in memory for this run only
// One run at a time. Every Vault call carries the run's X-Correlation-Id and
// the case's purpose code (X-Observatory-Purpose, D10).
import { readFileSync } from 'node:fs';
import { randomBytes, randomUUID } from 'node:crypto';
import { said } from './said.js';

export class CaseError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const SUMMARY_SQL = 'SELECT count(*)::int AS entries, sum(amount_cents)::bigint AS balance_cents FROM ledger_entries';

// What a step may show of Vault's answer: a KV read keeps its metadata (version,
// labels), never the value; a credential keeps its username and lease, never
// the password.
export function safeSaid(as, method, path, r) {
  const s = said(as, method, path, r);
  const d = r?.json?.data;
  if (path.includes('/kv/data/')) s.data = d?.metadata ? { metadata: d.metadata } : null;
  else if (path.includes('/database/creds/')) s.data = d ? { username: d.username } : null;
  if (r?.json?.lease_id) s.lease = { lease_id: r.json.lease_id, lease_duration: r.json.lease_duration, renewable: r.json.renewable };
  return s;
}

const WORKLOAD = 'payments-batch (AppRole)';
const NEIGHBOUR = 'the neighbour (stage step)';
// Where a real envelope comes from (sys/wrapping/lookup's creation_path).
const OUR_ENVELOPE = /(^|\/)auth\/approle\/role\/payments-batch\/secret-id$/;

export function createCases({ cases, call, ns, consoleToken, issuer, store, newPgClient, approleDir, mailbox, entityIdOf, now = () => new Date() }) {
  let busy = false;

  async function credential(kase, session, headers) {
    const p = cases.principals[kase.principal];
    switch (kase.flow) {
      case 'human':
        return { token: session.token, actor: `${kase.principal} (her session)` };
      case 'agent_autonomous':
        return { token: issuer.mint({ sub: p.subject, rar: kase.rar }), actor: `${kase.principal} (JWT, sub ${p.subject})` };
      case 'agent_obo': {
        const subjectEntity = await entityIdOf(kase.subject);
        if (!subjectEntity || session.entity !== subjectEntity)
          throw new CaseError(403, `only ${kase.subject}, signed in, can delegate to ${kase.principal}`);
        return { token: issuer.mint({ sub: kase.subject, act: p.actor, rar: kase.rar }), actor: `${kase.principal} for ${kase.subject} (delegation JWT)` };
      }
      case 'workload':
        return null; // it knocks first: the door steps below log it in
      default:
        throw new CaseError(500, `unknown flow ${kase.flow}`);
    }
  }

  function appEvent(corr, fact) {
    const at = now().toISOString();
    store.add({ source: 'application', id: randomUUID(), at, body: { at, correlation_id: corr, ...fact }, facts: [{ kind: 'app.event', at, correlation_id: corr, ...fact }] });
  }

  async function run(session, caseId) {
    const kase = cases.cases.find((c) => c.id === Number(caseId));
    if (!kase) throw new CaseError(404, `no case ${caseId}`);
    if (busy) throw new CaseError(409, 'another case is running; wait for it');
    busy = true;
    // The envelope is taken under the run lock and before anything is sent or
    // recorded: an empty mailbox is a 409 with nothing in Vault's audit log.
    const take = kase.steps.find((s) => s.startsWith('take:'));
    let envelope = null;
    let secretId = null; // this run only, never recorded
    try {
      envelope = take ? mailbox.take(take.slice(5)) : null;
    } catch (e) {
      busy = false;
      throw e;
    }
    const secret = cases.secrets[kase.secret];
    const corr = `run-${kase.id}-${randomBytes(4).toString('hex')}`;
    const run8 = corr.slice(-8);
    const headers = { 'X-Correlation-Id': corr, 'X-Observatory-Purpose': kase.purpose };
    const rec = { id: corr, case_id: kase.id, principal: kase.principal, correlation_id: corr, started_at: now().toISOString(), steps: [] };
    store.saveRun(rec);
    const clients = [];
    let cred = null;
    let creds = null; // { username, password, lease_id }: memory only, this run only
    let kvVersion = null;
    let outcome = 'allowed';
    const connect = async () => {
      const c = newPgClient({ host: 'postgres', port: 5432, database: 'finance', user: creds.username, password: creds.password, application_name: `${kase.principal}:${run8}`, connectionTimeoutMillis: 5000, query_timeout: 10000,
        // TLS, verified: the lab CA comes in through NODE_EXTRA_CA_CERTS; the certificate names postgres.
        ssl: { rejectUnauthorized: true, servername: 'postgres' } });
      c.on('error', () => {}); // a dropped connection must not crash the API
      await c.connect();
      return c;
    };
    const dbStep = async (step, fn) => {
      try {
        rec.steps.push({ step, ...(await fn()) });
      } catch (e) {
        rec.steps.push({ step, db: { ok: false, error: e.message, code: e.code || null } });
      }
    };
    try {
      cred = await credential(kase, session, headers);
      for (const step of kase.steps) {
        if (outcome === 'denied' || outcome === 'refused-at-door') break;
        if (step.startsWith('take:')) {
          const kind = step.slice(5);
          rec.steps.push({ step: 'take', actor: WORKLOAD, envelope: kind, door: `took a ${kind} envelope from the mailbox (${mailbox.counts()[kind]} left)` });
        } else if (step === 'neighbour-unwrap') {
          // Case 12's stage step: the envelope opened before its owner did.
          // What it gets back is dropped at once.
          const path = ns('sys/wrapping/unwrap');
          const r = await call(envelope, 'POST', path, { headers });
          rec.steps.push({ step, actor: NEIGHBOUR, vault: safeSaid(NEIGHBOUR, 'POST', path, r), door: r.ok ? 'the neighbour opened the envelope and threw the secret id away' : 'the neighbour could not open it' });
        } else if (step === 'inspect') {
          // The visitor checks the envelope before opening it (lookup does not open it).
          const path = ns('sys/wrapping/lookup');
          const r = await call(envelope, 'POST', path, { body: {}, headers });
          const made = r.json?.data?.creation_path || '';
          const ours = r.ok && OUR_ENVELOPE.test(made);
          rec.steps.push({ step, actor: WORKLOAD, vault: safeSaid(WORKLOAD, 'POST', path, r),
            door: ours ? `Vault made it on ${made} at ${r.json.data.creation_time}`
              : r.ok ? `not made on payments-batch's secret id path (${made}): not opened`
                : 'Vault does not know this envelope: opened before, or expired' });
          if (!ours) outcome = 'refused-at-door';
        } else if (step === 'unwrap') {
          const path = ns('sys/wrapping/unwrap');
          const r = await call(envelope, 'POST', path, { headers });
          rec.steps.push({ step, actor: WORKLOAD, vault: safeSaid(WORKLOAD, 'POST', path, r) });
          if (r.ok) secretId = r.json.data.secret_id;
          else outcome = 'refused-at-door';
        } else if (step === 'login' || step === 'login-again') {
          const path = ns('auth/approle/login');
          const body = { role_id: readFileSync(`${approleDir}/role_id`, 'utf8').trim(), secret_id: secretId };
          const r = await call(null, 'POST', path, { body, headers });
          rec.steps.push({ step, actor: WORKLOAD, vault: safeSaid(WORKLOAD, 'POST', path, r) });
          if (!r.ok) { outcome = 'refused-at-door'; continue; }
          // Not revoked after the run: revoking the token would revoke the lease
          // it created too, and case 9 is about a credential left unused. The
          // token expires by itself (token_ttl 300 s).
          cred = { token: r.json.auth.client_token, actor: WORKLOAD };
        } else if (step === 'read' || step === 'creds') {
          const path = ns(secret.path);
          const r = await call(cred.token, 'GET', path, { headers });
          rec.steps.push({ step, actor: cred.actor, vault: safeSaid(cred.actor, 'GET', path, r) });
          if (!r.ok) { outcome = 'denied'; continue; }
          if (step === 'read') kvVersion = r.json?.data?.metadata?.version ?? null;
          else creds = { username: r.json.data.username, password: r.json.data.password, lease_id: r.json.lease_id };
        } else if (step === 'connect') {
          await dbStep(step, async () => {
            clients.push(await connect());
            return { db: { ok: true, user: creds.username, application_name: `${kase.principal}:${run8}` } };
          });
        } else if (step === 'query') {
          await dbStep(step, async () => {
            const c = clients.at(-1);
            if (!c) throw new Error('no open session');
            const r = await c.query(SUMMARY_SQL);
            return { db: { ok: true, rows: r.rows } };
          });
        } else if (step === 'disconnect') {
          await dbStep(step, async () => {
            for (const c of clients.splice(0)) await c.end();
            return { db: { ok: true } };
          });
        } else if (step === 'reconnect') {
          await dbStep(step, async () => {
            const c = await connect();
            clients.push(c);
            return { db: { ok: true, note: 'a new login with the same credential worked' } };
          });
        } else if (step === 'revoke') {
          const path = ns('sys/leases/revoke');
          const r = await call(consoleToken(), 'POST', path, { body: { lease_id: creds.lease_id }, headers });
          rec.steps.push({ step, actor: 'console (the responder)', vault: said('console', 'POST', path, r) });
          if (r.ok) appEvent(corr, { action: 'revoked', actor: 'console (the responder)', lease_id: creds.lease_id, detail: 'the responder revoked the lease while a session was open' });
        } else if (step === 'app-event') {
          appEvent(corr, { action: 'used', actor: kase.principal, detail: `${kase.principal} used ${kase.secret} version ${kvVersion} to call the ledger API (the lab's simulated call)` });
          rec.steps.push({ step, application: { recorded: true } });
        }
      }
    } catch (e) {
      outcome = 'failed';
      rec.steps.push({ step: 'error', error: e.message });
      throw e;
    } finally {
      for (const c of clients) await c.end().catch(() => {});
      creds = null;
      envelope = null;
      secretId = null;
      rec.finished_at = now().toISOString();
      rec.outcome = outcome;
      store.saveRun(rec);
      busy = false;
    }
    return rec;
  }

  return { run, busy: () => busy };
}
