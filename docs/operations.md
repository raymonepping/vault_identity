# Operations

Every operation is a `make` target; `make help` lists them all.

## Start, stop, check

| Situation | Command |
| --- | --- |
| First run | `make env-init`, put `VAULT_LICENSE` in `.env`, `make license && make lab` |
| Daily start, or the Lab Index's Start | `make up` (`RUNTIME=podman` is accepted; anything else stops) |
| Stop, or the Lab Index's Stop | `make down` (containers stop, volumes stay) |
| Five minutes before a talk | `make show-ready` |
| After a rehearsal or a show | `make stage-reset CONFIRM=yes` |
| Something looks wrong | `make doctor` (read-only; names the fix) |
| Full check | `make verify` (includes `make rehearsal`), `make test-ui` |

`make up` installs the licence from `.env` when it is missing (or stops with
the instruction), runs `make lab` on a lab that was never built, and
otherwise brings back vault-s, vault-1..3, PostgreSQL, the credentials
(re-minted only when invalid) and the app. It never asks a question: the Lab
Index runs it with stdin closed. Measured 2026-11-12: `make down` 8 s,
`make up` from stopped 26 s.

## Reset what a show changes

`make stage-reset CONFIRM=yes`: every `finance-readonly` lease is revoked
(the generated roles are dropped), the KV labels go back to
`config/cases.json`, and the API clears its evidence store and ingests from
that moment on, and the mailbox is topped up. Vault's audit files and
PostgreSQL's log are never edited.

## The mailbox

Each run of case 9 or 11 to 14 takes one envelope. `make up`, `make
stage-reset` and `make mailbox` top it up to `VID_ENVELOPES_DOOR`,
`_STREET` and `_ONCE` (6, 2, 2) and replace expired or opened ones. The
Cases page shows the level; an empty kind disables its cases with the
refill hint. `make idempotency` tops it up first, by design.

## Tokens, keys and passwords

| What | File (0600) | Renewal |
| --- | --- | --- |
| Tool tokens `tf-*`, `ansible-*` | `.secrets/vault/tokens/` | periodic, renewed on every use |
| Seal tokens | `.secrets/vault/seal/vault-N` | `make seal-token-status`, `make seal-token-rotate NODE=` |
| Console token (`obs-console`) | `.secrets/vault/tokens/console` | periodic 24h, the API renews it hourly; `make people` re-mints an invalid one |
| Noor's password | `.secrets/people/noor` | created once; `make people-copy-password` copies, never prints |
| The workload's AppRole role id | `.secrets/approle/payments-batch/role_id` | an identifier, not a credential |
| The workload's envelopes (wrapped secret ids) | `.secrets/approle/payments-batch/mailbox/` | 8 hours each; `make mailbox` (every `make up`, `make stage-reset`) replaces expired or opened ones |
| The lab issuer's key pair | `.secrets/issuer/` | created once by `make gen-certs`; the public key is in Vault's profile |
| PostgreSQL's bootstrap password | `.secrets/data/pg-bootstrap` | used once by Terraform, then rotated away (`make data`) |

## Bootstrap policies

`vault/policies/bootstrap/*.hcl` are written with the init root token, which
is then revoked. To change one: `make root-regen CLUSTER=vault`, then
`VID_ROOT_FILE=.secrets/vault/root-vault scripts/ansible.sh bootstrap`, then
`make root-revoke CLUSTER=vault`, and record the use in `docs/STATE.md`. On a
young lab with nothing to keep, `make clean-slate` and `make lab` do the
same without a root token.

## Upgrading Vault Enterprise

`make update` asks Docker Hub whether a newer `X.Y.Z-ent` with an arm64
image exists, or whether the pinned tag was rebuilt. It changes nothing.

`make upgrade VERSION=X.Y.Z-ent` (from vault_dance):

1. refuses a downgrade (Raft data is not downgrade-safe) and asks
   `CONFIRM=yes` for a minor or major jump;
2. pulls the image and checks it is arm64;
3. gate: a throwaway dev-mode container (`vid-upgrade_gate`, no network)
   must report the version and a licence that still lists Namespaces and
   Agentic IAM; `GATE_ONLY=1` stops here;
4. `make backup`;
5. vault-1 to vault-3 one at a time, followers first, each back unsealed on
   the new version with three voters; the leader steps down and goes last;
6. vault-s last, unsealed with the saved key;
7. re-pins `VAULT_ENT_IMAGE` in `config/defaults.conf`.

Then `make clock-sync && make verify && make probe && make test-ui`. A
failed node stops the run with the command that puts it back on the pinned
image; a finished upgrade is undone only by restoring a backup.

## Backup and starting over

- `make backup`: Raft snapshots of vault-s and the cluster, a consistent copy
  of the evidence store, and the secrets, into `backups/<time>/`.
- `make clean-slate` (type DELETE): removes every `vid-` container and
  volume, moves credentials to `.secrets/legacy/<time>/`; keeps the CA, the
  issuer key, the licence and the images. Then `make lab`.

## Measuring Vault again

`make probe` runs 59 cases in a scratch namespace on the 4h probe token that
bootstrap mints, and rewrites `docs/capabilities.md`. After four hours the
probe token is gone: re-mint it with the root-regen cycle above.
