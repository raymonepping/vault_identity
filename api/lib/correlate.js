// lib/correlate.js: the evidence chain of one case run, derived from facts on
// every read (pure; no I/O). Five links, each with its state, the rule that
// joined it and the facts it rests on (input/03.md):
//   Confirmed   a direct, tested join: Vault's request and response share
//               request.id (R1); a lease lookup is Vault's own answer (R4)
//   Correlated  independent sources match on a stable identifier: the
//               generated username (R2) or the run's correlation id (R3)
//   Partial     something is there, a link is missing (or still in its window)
//   Unmatched   the window passed and no source shows a match (R5)
//   Unknown     the source was not readable
// "n/a" marks a link the secret kind does not have (a KV read issues no
// lease). Missing evidence never becomes a match.
// A workload knocks first (prompt 10): a sixth link, knocked, comes before
// requested. A knock refused at the door leaves the other five n/a.

export const RULES = {
  R1: 'request.id: the audit request and response entries share it',
  R2: 'the generated database username equals the PostgreSQL user, connection after issuance',
  R3: 'the run correlation id: X-Correlation-Id in the audit entry, the application event, or application_name',
  R4: 'sys/leases/lookup: Vault answers for the lease id',
  R5: 'no PostgreSQL connection for the username within the consumption window',
  R6: 'the same audit HMAC in two requests: the same value (envelope or secret id), never seen',
  R7: 'the role_id HMAC equals the one of an earlier successful login, whose record names the role',
};

const link = (name, state, detail, { rule = null, facts = [], source = null } = {}) =>
  ({ link: name, state, detail, rule, rule_text: rule ? RULES[rule] : null, source, facts: facts.map((f) => f.id) });

const ms = (x) => (typeof x === 'number' ? x : Date.parse(x));
const after = (a, b) => ms(a) >= ms(b);
const SKEW_MS = 5_000; // both sources run in one VM; allow small clock skew

const SECRET_PATH = /^(kv\/data|database\/creds)\//;

// The run's answer to its secret request: the last response on a secret path
// with the run's correlation id (a run may also revoke a lease or log in).
export function secretResponse(facts, corr) {
  return facts.filter((f) => f.kind === 'vault.response' && f.correlation_id === corr && SECRET_PATH.test(f.data.path)).at(-1) || null;
}

const DOOR_PATH = /^(sys\/wrapping\/(lookup|unwrap)|auth\/approle\/login)$/;
const fp = (h) => (h ? h.slice('hmac-sha256:'.length, 'hmac-sha256:'.length + 8) : null);
const clock = (iso) => `${String(iso).slice(11, 23)} UTC`;
const LINKS = ['requested', 'decided', 'issued', 'used', 'ended'];

// knock(): the door attempts of one run, oldest first, and the knocked link.
// Each attempt is one request.id (its request and response entries; a refused
// unwrap or lookup has only the request). The actor comes from the run's own
// record of its door steps (in order), never from the audit log.
export function knock({ run, facts, auditUnknown }) {
  const corr = run.correlation_id;
  const byId = new Map();
  for (const f of facts) {
    if (f.correlation_id !== corr || !f.data.door || !DOOR_PATH.test(f.data.path)) continue;
    const a = byId.get(f.vault_request_id) || {};
    a[f.kind === 'vault.request' ? 'req' : 'resp'] = f;
    byId.set(f.vault_request_id, a);
  }
  const steps = (run.steps || []).filter((s) => s.vault && DOOR_PATH.test(String(s.vault.path).replace(/^[^/]+\//, '')));
  const attempts = [...byId.values()].map(({ req, resp }) => {
    const f = resp || req;
    const d = f.data.door;
    const error = resp ? resp.data.error || (d.reason_hmac ? "refused; the reason is HMAC'd in the audit log" : null) : req.data.error || null;
    return { at: (req || resp).at, op: d.op, ok: Boolean(resp) && !error, pending: !resp && !error, error, value: d.op === 'login' ? d.secret_id_hmac : d.token_hmac, role_id: d.role_id_hmac, pair: Boolean(req && resp), facts: [req, resp].filter(Boolean), resp };
  }).sort((a, b) => a.at.localeCompare(b.at));
  attempts.forEach((a, i) => { a.actor = steps[i]?.actor || null; });

  // Who knocked: the run's own successful login names the role (R1); a
  // refused one only through an earlier successful login with the same
  // role_id HMAC (R7). Otherwise nobody is named.
  const login = attempts.find((a) => a.op === 'login' && a.ok);
  let knocker = { name: login?.resp.data.auth_metadata.role_name || null, rule: login ? 'R1' : null };
  const roleId = attempts.find((a) => a.role_id)?.role_id;
  if (!attempts.some((a) => a.op === 'login')) knocker = { name: null, rule: null, note: 'no login: the knock never said who it was' };
  else if (!knocker.name && roleId) {
    const seen = facts.find((f) => f.kind === 'vault.response' && f.data.door?.op === 'login' && !f.data.error && !f.data.door.reason_hmac
      && f.data.door.role_id_hmac === roleId && f.data.auth_metadata.role_name);
    if (seen) knocker = { name: seen.data.auth_metadata.role_name, rule: 'R7' };
  }

  const refused = attempts.find((a) => !a.ok && !a.pending);
  let l;
  if (refused) {
    const what = refused.op === 'login' ? 'secret id' : 'envelope';
    const earlier = attempts.find((a) => a !== refused && a.ok && a.value && a.value === refused.value && a.at <= refused.at);
    if (earlier) {
      l = link('knocked', 'Correlated', `the same ${what} (hmac ${fp(refused.value)}) was ${earlier.op === 'login' ? 'used to log in' : 'opened'} at ${clock(earlier.at)}${earlier.actor ? ` by ${earlier.actor}` : ''}; the ${refused.op} at ${clock(refused.at)} was refused: ${refused.error}`,
        { rule: 'R6', facts: [...earlier.facts, ...refused.facts], source: 'vault-audit' });
    } else {
      l = link('knocked', 'Confirmed', `the ${refused.op} at ${clock(refused.at)} was refused: ${refused.error}`, { rule: refused.pair ? 'R1' : null, facts: refused.facts, source: 'vault-audit' });
    }
  } else if (login) {
    l = link('knocked', 'Confirmed', `${knocker.name || 'an AppRole caller'} logged in at ${clock(login.at)} with secret id hmac ${fp(login.value)}`, { rule: 'R1', facts: login.facts, source: 'vault-audit' });
  } else {
    l = link('knocked', auditUnknown ? 'Unknown' : 'Partial', auditUnknown ? 'the audit log is not readable' : attempts.length ? 'no login in the audit log yet' : 'no door record for this run yet', { source: 'vault-audit' });
  }
  return {
    link: l,
    refused: Boolean(refused),
    error: refused?.error || null,
    knocker,
    attempts: attempts.map((a) => ({ at: a.at, op: a.op, actor: a.actor, ok: a.ok, error: a.error, fp: fp(a.value) })),
  };
}

// investigate({ run, kase, facts, readable, windowSeconds, now })
//   readable: { audit: bool|null, postgres: bool|null }
export function investigate({ run, kase, facts, readable = {}, windowSeconds = 60, now = Date.now() }) {
  const corr = run.correlation_id;
  const run8 = corr.slice(-8);
  const secretFacts = facts.filter((f) => f.correlation_id === corr && f.kind.startsWith('vault.') && SECRET_PATH.test(f.data.path));
  const resp = secretResponse(facts, corr);
  const req = resp ? secretFacts.find((f) => f.kind === 'vault.request' && f.vault_request_id === resp.vault_request_id) : secretFacts.find((f) => f.kind === 'vault.request');
  const auditUnknown = readable.audit === false;
  const dynamic = kase.secret_kind === 'leased_dynamic';
  const chain = [];
  const door = kase.flow === 'workload' ? knock({ run, facts, auditUnknown }) : null;
  if (door?.refused) {
    return {
      chain: [door.link, ...LINKS.map((n) => link(n, 'n/a', 'never got past the door'))],
      principals: null,
      decision: { outcome: 'refused-at-door', error: door.error, code: null, granting_policies: [], policy_allowed: null, authorization_details: null, purpose: kase.purpose ?? null, jwt: null },
      afterRevoke: [],
      door: { knocker: door.knocker, attempts: door.attempts },
      settled: true,
    };
  }
  if (door) chain.push(door.link);

  // 1. Requested
  if (req && resp) chain.push(link('requested', 'Confirmed', `${req.data.operation} ${req.data.path}`, { rule: 'R1', facts: [req, resp], source: 'vault-audit' }));
  else if (req || resp) chain.push(link('requested', 'Partial', 'only one of the request and response entries is in the audit log', { facts: [req || resp], source: 'vault-audit' }));
  else chain.push(link('requested', auditUnknown ? 'Unknown' : 'Partial', auditUnknown ? 'the audit log is not readable' : 'no audit record for this run yet', { source: 'vault-audit' }));

  // 2. Decided (Vault's own record; never simulated)
  const denied = Boolean(resp?.data.error);
  if (resp) chain.push(link('decided', 'Confirmed', denied ? `denied: ${resp.data.error_code}` : 'allowed', { rule: 'R1', facts: [resp], source: 'vault-audit' }));
  else chain.push(link('decided', auditUnknown ? 'Unknown' : 'Partial', 'no response entry yet', { source: 'vault-audit' }));

  // 3. Issued
  if (!resp || denied) chain.push(link('issued', denied ? 'n/a' : 'Partial', denied ? 'nothing issued: the request was denied' : 'no response entry yet'));
  else if (!dynamic) chain.push(link('issued', 'Confirmed', `KV v2 version ${resp.data.kv_version ?? '(not in the record)'}`, { rule: 'R1', facts: [resp], source: 'vault-audit' }));
  else if (resp.lease_id && resp.db_user) chain.push(link('issued', 'Confirmed', `lease ${resp.lease_id}, database user ${resp.db_user}`, { rule: 'R1', facts: [resp], source: 'vault-audit' }));
  else chain.push(link('issued', 'Partial', 'the response has no lease id or username', { facts: [resp], source: 'vault-audit' }));

  // 4. Used
  const user = resp?.db_user || null;
  const issuedAt = resp?.at || run.started_at;
  const connects = user ? facts.filter((f) => f.kind === 'pg.connect' && f.db_user === user && after(f.at, Date.parse(issuedAt) - SKEW_MS)) : [];
  const appUse = facts.filter((f) => f.kind === 'app.event' && f.correlation_id === corr && f.data.action === 'used');
  if (!resp || denied) chain.push(link('used', 'n/a', denied ? 'nothing was issued, so nothing could be used' : 'waiting for the issuance record'));
  else if (!dynamic) {
    if (appUse.length) chain.push(link('used', 'Correlated', `the application reported: ${appUse[0].data.detail}`, { rule: 'R3', facts: appUse, source: 'application' }));
    else chain.push(link('used', 'Partial', `Vault returned version ${resp.data.kv_version} to the caller; no application reported using it (a KV read issues no lease, so nothing else can)`));
  } else if (connects.length) {
    const named = connects.filter((f) => String(f.data.application_name || '').endsWith(run8));
    chain.push(link('used', 'Correlated', `PostgreSQL accepted ${connects.length} connection(s) as ${user}${named.length ? ` from application ${named[0].data.application_name}` : ''}`,
      { rule: named.length ? 'R2+R3' : 'R2', facts: connects, source: 'postgres' }));
  } else if (readable.postgres === false) chain.push(link('used', 'Unknown', 'the PostgreSQL log is not readable', { source: 'postgres' }));
  else {
    const ends = Date.parse(issuedAt) + windowSeconds * 1000;
    if (now < ends) chain.push(link('used', 'Partial', `no connection observed yet; the ${windowSeconds} s window ends ${new Date(ends).toISOString()}`, { source: 'postgres' }));
    else chain.push(link('used', 'Unmatched', `no matching connection observed in this ${windowSeconds} s telemetry window`, { rule: 'R5', source: 'postgres' }));
  }
  if (chain.at(-1).rule === 'R2+R3') chain.at(-1).rule_text = `${RULES.R2}; ${RULES.R3}`;

  // 5. Ended
  const lease = resp?.lease_id || null;
  const ended = lease ? facts.filter((f) => f.kind === 'lease.ended' && f.lease_id === lease) : [];
  const active = lease ? facts.filter((f) => f.kind === 'lease.active' && f.lease_id === lease).at(-1) : null;
  const revoked = facts.find((f) => f.kind === 'app.event' && f.correlation_id === corr && f.data.action === 'revoked');
  if (!dynamic) chain.push(link('ended', 'n/a', 'KV v2 has no lease: a read has no end'));
  else if (!lease) chain.push(link('ended', 'n/a', 'no lease was issued'));
  else if (ended.length) {
    const exp = active?.data.expire_time;
    const why = revoked ? `revoked by ${revoked.data.actor} at ${revoked.at}`
      : exp && after(ended[0].at, exp) ? `expired (expire_time ${exp}; Vault writes no audit entry for an expiry)`
        : 'ended before its expire_time with no revoke from this run (a revoked or expired parent token ends its leases too)';
    chain.push(link('ended', 'Confirmed', `${why}; lookup answers "${ended[0].data.answer}"`, { rule: 'R4', facts: revoked ? [revoked, ended[0]] : [ended[0]], source: 'vault-lease' }));
  } else if (active) chain.push(link('ended', 'Partial', `active until ${active.data.expire_time} (lease lookup)`, { rule: 'R4', facts: [active], source: 'vault-lease' }));
  else chain.push(link('ended', 'Partial', 'no lease lookup yet'));

  // After a revoke (case 10): what PostgreSQL observed from that user.
  const afterRevoke = revoked && user
    ? facts.filter((f) => f.db_user === user && f.kind.startsWith('pg.') && f.kind !== 'pg.connect' && after(f.at, revoked.at))
      .map((f) => ({ id: f.id, at: f.at, kind: f.kind, message: f.data.message, state_code: f.data.state_code }))
    : [];

  // Principals as Vault recorded them (P18): subject = auth.entity_id, actor
  // from auth.metadata. Configured context is the server's to add.
  const principals = resp ? {
    subject: { entity_id: resp.data.entity_id, flow: resp.data.flow, display_name: resp.data.display_name, metadata: resp.data.auth_metadata },
    actor: resp.data.auth_metadata.actor_entity_id ? { entity_id: resp.data.auth_metadata.actor_entity_id, name: resp.data.auth_metadata.actor_entity_name } : null,
  } : null;
  const decision = resp ? {
    outcome: denied ? 'denied' : 'allowed',
    error: resp.data.error,
    code: resp.data.error_code,
    granting_policies: resp.data.policy_results?.granting || [],
    policy_allowed: resp.data.policy_results?.allowed ?? null,
    authorization_details: resp.data.authorization_details,
    purpose: req?.data.purpose ?? null,
    jwt: resp.data.auth_metadata.jwt_issuer ? { issuer: resp.data.auth_metadata.jwt_issuer, unique_id: resp.data.auth_metadata.jwt_unique_id, audience: resp.data.auth_metadata.jwt_audience } : null,
  } : null;

  // Settled: nothing left that more time could change (the UI stops polling).
  const settled = Boolean(resp) && chain.every((l) => l.state !== 'Partial' || (l.link === 'ended' && l.facts.length > 0) || (l.link === 'used' && !dynamic));
  return { chain, principals, decision, afterRevoke, settled, door: door ? { knocker: door.knocker, attempts: door.attempts } : null };
}
