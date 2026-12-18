# Changelog

## Unreleased

- `make test-ui`, `test-ui-headed` and `screenshots` install `e2e/` dependencies when
  `node_modules` is missing or older than the lockfile.
- `make update` (is there a newer Vault Enterprise build?) and `make
  upgrade VERSION=` (gate, backup, rolling upgrade, re-pin), from
  vault_dance. `make verify` checks the pinned version instead of a fixed
  2.2.1; `make probe` records the version it measured.
- Vault Enterprise 2.2.2 (was 2.2.1), upgraded with `make upgrade`.
- A Stats page: what happened (the evidence store) and how Vault is doing
  (`/v1/sys/metrics` on every node, read without a token), in hand-drawn
  SVG charts with a table view each. Vault's listeners allow
  unauthenticated metrics and emit usage gauges every minute.

## 0.2.0 (2026-12-09)

- Knock knock: a chapter before the secret. Ansible (the doorman) gets
  payments-batch's secret ids only wrapped (`min_wrapping_ttl` on its
  bootstrap policy) and keeps them as envelopes in a mailbox (phase
  `mailbox`, `make mailbox`); no plain secret id is on disk any more.
- Cases 11 to 14: a knock that gets in, an envelope opened first by the
  neighbour, a secret id bound to another network, a secret id that works
  once. Case 9 now knocks too.
- Evidence: a sixth link, Knocked, in front of a workload's chain; rule R6
  (the same audit HMAC in two requests) and R7 (a refused knock named by an
  earlier login with the same role id HMAC). The console shows each knock
  with its HMAC fingerprint and the mailbox level.
- `make probe` 78 (door questions P60 to P71), `make rehearsal` 74,
  `make verify` 79, `make boundary` 64, `make test-ui` 28, 89 unit tests.
  Applying the policy change rebuilt the lab from nothing (no root token).

## 0.1.0 (2026-11-12)

- A seal Vault and a three-node Vault Enterprise 2.2.1 Raft cluster with
  Transit auto-unseal, scoped tool tokens and no root token after bootstrap.
- Namespace `observatory`: userpass, AppRole, KV v2 with labels, the
  database engine for PostgreSQL 17 (`finance-readonly`, root rotated away);
  two audit devices; the username of an issued credential in clear by
  design.
- Agentic IAM: the lab's own OAuth issuer (ES256), the profile
  `corvid-issuer`, two agents in the Agent Registry, on-behalf-of delegation
  bounded by Noor's baseline, the finance agent's ceiling and the RAR.
- The Identity Observatory (Node 24 API with `pg` and `node:sqlite`, React
  19, Vault daylight glass): ten cases, the evidence chain with five states,
  the decision panel, identities, secrets, a timeline of every fact.
- `make probe` (59 cases), `make rehearsal` (56), `make verify` (79),
  `make boundary` (62), `make test-ui` (24 with axe), 57 unit tests.
- PostgreSQL accepts network connections only over TLS 1.3 (the lab
  certificate); Vault and the API verify it. The API is reachable only behind
  the console's TLS.
- `make up` and `make down` work from the Lab Index (`RUNTIME=podman`); `make
  up` builds the lab on its first run.
