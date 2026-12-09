import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fromAudit, fromPg, identityFlow } from '../lib/normalize.js';
import * as F from './fixtures/evidence.js';

test('an OBO response: subject is auth.entity_id, the actor comes from metadata', () => {
  const { facts: [f] } = fromAudit(F.oboDbResponse, 'vault-2');
  assert.equal(f.kind, 'vault.response');
  assert.equal(f.flow, 'agent_obo');
  assert.equal(f.entity_id, F.NOOR);
  assert.equal(f.auth_metadata.actor_entity_name, 'finance-agent');
  assert.deepEqual(f.policy_results.granting, ['obs-noor', 'obs-finance-ceiling']);
  assert.equal(f.correlation_id, F.CORR);
  assert.equal(f.purpose, 'monthly-reconciliation');
  assert.equal(f.lease_id, F.LEASE);
  assert.equal(f.db_user, F.USER);
});

test('an HMAC value never becomes an identifier', () => {
  const e = structuredClone(F.oboDbResponse);
  e.response.data.username = 'hmac-sha256:abc';
  assert.equal(fromAudit(e, 'vault-1').facts[0].db_user, null);
});

test('a ceiling denial keeps the error verbatim and its code', () => {
  const { facts: [f] } = fromAudit(F.ceilingDenied, 'vault-1');
  assert.match(f.error, /CEILING_POLICY_DENIED: actor ceiling policy denied permission/);
  assert.equal(f.error_code, 'CEILING_POLICY_DENIED');
  assert.equal(f.policy_results.allowed, false);
});

test('the console token reading leases is not evidence', () => {
  assert.equal(fromAudit(F.consoleLookup, 'vault-1'), null);
});

test('another namespace is not evidence', () => {
  const e = structuredClone(F.oboDbRequest);
  e.request.namespace.path = 'probe-1/';
  assert.equal(fromAudit(e, 'vault-1'), null);
});

test('the flow comes from what Vault recorded, never a display name', () => {
  assert.equal(identityFlow({ display_name: 'JWT Token with Unique Identifier: x', metadata: {} }), 'unknown');
  assert.equal(identityFlow({ metadata: { username: 'noor' } }), 'human');
  assert.equal(identityFlow({ metadata: { role_name: 'payments-batch' } }), 'workload');
  assert.equal(identityFlow({ metadata: { jwt_issuer: 'https://i' } }), 'agent_autonomous');
});

test('jsonlog: the connect line names the application only in its message', () => {
  const { facts: [c] } = fromPg(F.pgConnect);
  assert.equal(c.kind, 'pg.connect');
  assert.equal(c.application_name, 'finance-agent:0a1b2c3d');
  assert.equal(c.tls, 'TLSv1.3');
  assert.equal(c.at, '2026-11-12T08:00:01.000Z');
  const { facts: [d] } = fromPg(F.pgDisconnect);
  assert.equal(d.kind, 'pg.disconnect');
  assert.equal(d.session_seconds, 1.5);
});

test('the postgres OS user (healthcheck, schema) is not evidence', () => {
  assert.equal(fromPg(F.pgHealthcheck), null);
});

// ── The door (prompt 10) ─────────────────────────────────────────────────────
test('a refused lookup leaves only a request entry: a door fact with the error and the envelope fingerprint', () => {
  const [e] = F.door.refusedOnly('run-12-00000001', 'd2', '2026-12-09T13:00:01.100Z');
  const f = fromAudit(e, 'vault-1').facts[0];
  assert.equal(f.kind, 'vault.request');
  assert.equal(f.error, 'wrapping token is not valid or does not exist');
  assert.deepEqual(f.door, { op: 'lookup', token_hmac: F.ENV, role_id_hmac: null, secret_id_hmac: null, reason_hmac: null });
});

test('a login keeps only the HMACs of role_id and secret_id', () => {
  const [, resp] = F.door.login('run-11-00000001', 'g1', '2026-12-09T13:00:01.100Z');
  const f = fromAudit(resp, 'vault-1').facts[0];
  assert.equal(f.door.op, 'login');
  assert.equal(f.door.role_id_hmac, F.ROLE_ID);
  assert.match(f.door.secret_id_hmac, /^hmac-sha256:/);
  assert.equal(f.auth_metadata.role_name, 'payments-batch');
});

test('a CIDR refusal: no audit error, the reason only as an HMAC', () => {
  const [, resp] = F.door.login('run-13-00000001', 'g2', '2026-12-09T13:00:01.100Z', { ok: false, reason: 'hmac-sha256:why' });
  const f = fromAudit(resp, 'vault-1').facts[0];
  assert.equal(f.error, null);
  assert.equal(f.door.reason_hmac, 'hmac-sha256:why');
});

test('wrapping calls outside a case run are not evidence', () => {
  const [e] = F.door.refusedOnly('ansible-mailbox', 'd9', '2026-12-09T13:00:01.100Z');
  assert.equal(fromAudit(e, 'vault-1'), null);
});
