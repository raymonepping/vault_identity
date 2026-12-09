# Who Used the Secret?

Corvid Ledger is a small, fictional finance company that closes its books
every month. Four principals touch two kinds of secret, and the lab asks the
same question each time: who requested the secret, which identity acted,
what Vault decided and issued, and what evidence shows it was used.

## Principals

| Principal | Kind | How Vault knows them |
| --- | --- | --- |
| Noor Haddad, finance analyst | human | userpass login; the same entity is the JWT subject `noor` when she delegates |
| Ledger agent, nightly reconciliation bot | autonomous AI agent | JWT from the lab issuer, registered in the Agent Registry |
| Finance agent, Noor's assistant | agent acting on behalf of Noor | delegation JWT: subject Noor, actor the finance agent; registered with a ceiling |
| payments-batch, a settlement job | workload | AppRole: a role id, and a secret id it unwraps from its mailbox |

## Secrets

- `kv/finance/reconciliation-api`: a static API key (KV v2) with descriptive
  labels in `custom_metadata`.
- `kv/finance/payroll-export`: restricted; Noor may read it, the finance
  agent's ceiling does not allow it.
- `database/creds/finance-readonly`: a dynamic PostgreSQL credential with a
  lease.

## The cases

1. Noor reads the reconciliation API key.
2. Noor requests database credentials and runs a query.
3. The ledger agent reads the API key on its own.
4. The ledger agent requests database credentials and reconciles.
5. Noor delegates the API key read to the finance agent.
6. Noor delegates the monthly reconciliation to the finance agent.
7. Noor delegates the payroll export to the finance agent: the ceiling says no.
8. The finance agent asks for database credentials with a token scoped to
   the API key: the RAR says no.
9. payments-batch requests credentials and never connects.
10. A session outlives its revoked credential.

## Before the secret: who's at the door?

The first ten cases start at the secret. These start one step earlier, at
the door, and they follow the joke:

| The joke | Vault |
| --- | --- |
| Knock knock. | a login request arrives |
| Who's there? | Vault asks for a claim: the role id |
| Lettuce. Lettuce who? | Vault asks for proof: the secret id |
| The punchline | a short-lived token with a narrow policy, or a shut door |

Ansible is the doorman. It asks Vault for payments-batch's secret ids, and
Vault answers only with an envelope (a response-wrapped token): Ansible's
policy sets `min_wrapping_ttl`, so it is refused a secret id in the clear.
The envelopes wait in a mailbox. Each knock takes one, checks that Vault
made it on payments-batch's secret id path, opens it and logs in.

- Case 11: Knock knock: payments-batch opens its envelope and gets in, then asks
  for a database credential and uses it.
- Case 12: Already opened: the neighbour (a stage step) opened the envelope first.
  payments-batch looks before it opens, and Vault no longer knows the
  envelope. The audit log keeps the envelope only as an HMAC, and the two
  requests carry the same one: the camera recognises the envelope without
  seeing it.
- Case 13: Right key, wrong street: the secret id only works from another network.
  Vault tells the caller why; its audit log keeps the reason as an HMAC.
- Case 14: One knock only: a secret id that works once is used twice. The second
  login is refused with the same words as a secret id that never existed;
  only the matching HMAC of the first login tells them apart.

Who knocks for the doorman? Ansible holds the envelopes and could open one
itself. The defence is detection: the owner's look then fails, as in
case 12. In production the hard part is Ansible's own Vault identity.

## What the lab proves, and what it only illustrates

Proves: Vault records who requested and what it decided, and for an agent
acting on behalf of a person it records both; PostgreSQL records who
connected; joining the two by stable identifiers shows who used a
credential, and the console says how strong each join is. At the door,
Vault refuses the doorman an unwrapped secret id, an envelope opens once,
and the audit log ties a refused knock to an earlier one by HMAC.

Illustrates only: the API runs every principal for one presenter (also the
neighbour); the lab's own issuer stands in for an enterprise identity
provider; envelopes live 8 hours, not minutes; Corvid Ledger is fiction;
one Mac is not production.
