# State

What was built, deferred and learned per build prompt. Read this first.

## Prompt 01: Foundation (2026-11-12)

- Copied from `../vault_governor` git HEAD (`git archive`, not its working
  tree), renamed `vgov`→`vid`, ports 19400→19500 and 13900→14000. Removed
  what this lab does not use: SCIM (`roster.*`, `api/lib/scim.js`),
  Sentinel, control groups, Transit, the chapters and their pages and
  tests, `story-check`, `config/{roster,story}.json`, governor's docs and
  screenshots. Removed the scaffold's `main.tf`, `FOLDER_TREE.md`,
  `sanity_check.md`, `.dockerignore` (replaced by `.containerignore`).
- `config/cases.json`: the ten cases and four principals; validated by
  `scripts/cases-check.js` (5 unit tests).
- `make gen-certs` also creates the lab issuer's ES256 key pair in
  `.secrets/issuer/` (D12), once.
- Tool versions: Terraform 1.14.2, ansible-core 2.21.3, Node 25.2.1 on the
  host (containers run Node 24), Podman 6.1.4, jq 1.8.2, shellcheck 0.11.0,
  gitleaks 8.30.1.

## Prompt 02: Seal, cluster, data stack (2026-11-12)

- Phases seal-up 9 s, seal-init 16 s, vault-seal 4 s, seal-tokens 5 s,
  vault-up 4 s, bootstrap 30 s, data-up about 20 s. Restart (`vault-down`,
  `vault-up`) 29 s. `make boundary`: 40 tool checks pass.
- Bootstrap policies rewritten for namespace `observatory` (D7): tf-platform
  owns audit devices, audited headers, mounts, auth, policies `obs-*`,
  identity, the OAuth profile and the Agent Registry; ansible-platform owns
  rotate-root, Noor's user, the AppRole secret id, the console token, KV
  values and labels, and `revoke-prefix` for the stage reset.
- `compose/data`: `vid-postgres` (17.11), local socket peer auth, network
  scram, jsonlog to volume `vid-pg_log`. Learned: an init container with
  `cap_drop: ALL` did not prepare the log volume (the first start then died
  on `could not open log file ... Permission denied` and left a data volume
  without the `finance` database); the postgres entrypoint, still root, now
  chowns the log directory itself. The healthcheck runs `pg_isready` as the
  postgres OS user (`gosu`), else peer auth logs a FATAL every interval.

## Prompt 03: Probe (2026-11-12)

- `make probe`: 58 of 58 in 65 s, `docs/capabilities.md`. Signer
  `api/lib/jwt.js` (shared with the API's issuer), `scripts/probe-jwt.js`.
- Design changes from the answers (brief updated): case 10 shows a session
  that stays connected without privileges (REVOKE + DROP ROLE), not one that
  keeps working; the decision panel shows `granting_policies` as recorded
  evidence; the collector reads `application_name` from the
  `connection authorized` message (no field) and from the `disconnection`
  line; expiry is inferred from the lease's `expire_time` and lookup, never
  from an audit event (there is none).

## Prompt 04: Platform, data, people, stage, `make lab` (2026-11-12)

- Terraform `vault-platform`: two audit devices (file + stdout), audited
  header `X-Observatory-Purpose`, namespace, userpass, AppRole role
  `payments-batch`, token role `obs-console`, KV v2, database (connection
  `finance` with `password_wo`, role `finance-readonly`, username not
  HMAC'd), six `obs-*` policies, three entities, Noor's userpass alias,
  three profile aliases (synthetic accessor), profile `corvid-issuer`
  (static ES256 key), two Agent Registry records. Plan empty after apply.
- Learned: `sys/config/oauth-resource-server/*` needs `sudo`, also to read
  (403 without it; measured in a scratch namespace). The bootstrap policy
  could not be widened after root revocation, so the lab was rebuilt from
  nothing (`make clean-slate`, no root-regen): 83 s to vault-platform.
- Ansible: `data` (rotate-root once, marker file; schema and six synthetic
  rows via peer auth), `people` (Noor's password, AppRole role id and a
  secret id with metadata, console token), `stage` (KV values once, labels
  from `config/cases.json`), `validate` (15 checks), `stage-reset` (revoke
  every finance-readonly lease). All second runs `changed=0`.
- `make boundary` 62 checks (tool, Noor, payments-batch, console).
  `make lab` on a built lab: 61 s, gates green. Removed governor's Layers
  (`scripts/layers.sh`): this console has no Layers page.

## Prompt 05: API (2026-11-12)

- Node 24, one dependency `pg` 8.23.1. `lib/store.js` (`node:sqlite`, WAL,
  raw_event insert-only and UNIQUE by source id, facts point at their raw
  row, runs, cursors), `lib/normalize.js` (audit entry or jsonlog line to
  facts; only probe-found fields; the flow from what Vault recorded, never a
  display name), `lib/collector.js` (three audit files and the jsonlog every
  second, replay-safe offsets, truncation, half lines; lease lookups every
  tenth cycle, one record per state), `lib/correlate.js` (the chain, rules
  R1 to R5, five states plus n/a, pure), `lib/issuer.js` + `lib/jwt.js`
  (ES256 with node:crypto), `lib/cases.js` (each principal's own
  credential, one run at a time, correlation id and purpose on every call,
  passwords in memory only), `server.js` (13 routes, all but healthz behind
  Noor's session; a run takes no body). 48 unit tests.
- Correlations are derived on read, not stored (deviation from the brief's
  `link` table): a rule change never leaves stale links. The reset is
  `podman exec vid-api node scripts/reset.js`, not an HTTP route.
- Learned: an entity alias bound to the profile by `mount_accessor` is
  accepted but never authenticates a JWT (403, no auth in the audit entry);
  bound by `profile_name` + `external_id` it works. Terraform now writes
  profile aliases with `vault_generic_endpoint` (probe P10 added). Revoking
  an AppRole token revokes the leases it created, so the runner lets the
  workload's token expire (case 9 shows an unused credential). A lease issued
  to a JWT caller is capped at the JWT's expiry (5 min, not the role's 600 s).
  A run's last response may be its revoke: the chain picks the response on
  the secret path (`secretResponse`, tested).

## Prompt 06: Console (2026-11-12)

- Six pages (Overview, Cases, Investigation, Identities, Secrets, Timeline)
  on governor's shell and glass CSS; `evidence.css` holds the chain, lanes,
  chips. DESIGN.md rewritten. `make test-ui`: 24 passed (axe 0 on every page,
  desktop and phone, and signed out; cases 1, 6, 7, 9 from the UI).
  Screenshots in `docs/screenshots/` reviewed: brand shortened to
  "Observatory", the after-revoke notice amber, the responder named in the
  story, the verdict mentions a revoke.

## Prompt 07: Rehearsal and daily operations (2026-11-12)

- `make rehearsal`: 55 checks in 69 s: all ten cases with their Vault answer
  and chain states, both principals of an OBO request and the granting
  policies, the ceiling and RAR codes, the after-revoke refusals, the unused
  credential going Unmatched after its 60 s window, the JWT lease cap; the
  refusals (no session, a run with parameters, a foreign origin, an agent
  signing in, the console token on values, credentials and other leases,
  four JWTs Vault must refuse, signed with the lab key); no password, JWT or
  KV value in any answer, log or image.
- `make verify`: 76 passed, 0 failed in 151 s (sections podman, vault,
  units, platform, stage, data, app, console, boundary, drift, idempotency,
  secrets, rehearsal).
- `make down` 8 s (0 running, volumes kept), `make up RUNTIME=podman` 26 s
  from stopped (clock, vault, data, credentials kept, app). `make doctor`
  rewritten for this lab: nothing wrong. `make backup` adds the evidence
  store (VACUUM INTO inside the API).

## Prompt 08: The Lab Index, end to end (2026-11-12)

`../vault_lab_index` unchanged; its portal `vlix-ui` was running. A refresh
lists vault_identity as **eligible**, prefix `vid-` (source `lab`, from
`.claude/CLAUDE.md`), status `running`; the card shows the README's title
"vault_identity: Who Used the Secret?" and its first paragraph. Through the
dashboard's own buttons (Playwright): **Stop** with its confirmation, then
`stopped` after **8 s** (0 running, 12 `vid-` volumes kept); **Start** ran
`make up RUNTIME=podman`, `running` after **30 s**, operation `up`
`succeeded`, exit 0. A run made before a `make down && make up` is still in
the evidence store afterwards (its chain intact). Screenshots:
`docs/screenshots/lab-index-running.png`, `-stopped.png`, `-started.png`.
No other lab was started or stopped.

## Prompt 09: Docs, public readiness and the final run (2026-11-12)

- README (the Lab Index card now reads "vault_identity: Who Used the
  Secret?"), `docs/architecture.md`, `docs/operations.md`,
  `docs/security-model.md`, `docs/evidence-model.md` (input/03's contract as
  built: sources, join fields, rules R1 to R5, states, gaps),
  `docs/ownership.md`, `CHANGELOG.md`, `CONTRIBUTING.md`; CI runs
  `cases-check` and installs the API's `pg`; Dependabot covers `api/` too.
  markdownlint clean (the generated `capabilities.md` disables the rules its
  verbatim quotes break; tabs in quotes become spaces).
- Removed governor's unused CSS (19 rules). The probe now also measures an
  unregistered subject with a correct alias: 400 "OAuth credentials require
  the entity to have an agent registration" (59 cases).
- Public readiness: the private set is ignored (`git check-ignore`), gitleaks
  finds nothing in the files to commit (one false positive allowlisted as in
  vault_pipeline: `password_authentication = "scram-sha-256"`), no private
  path or e-mail.
- Final runs: from a stopped stack `make down` 18 s, `make up` 31 s,
  `make verify` 76/0 (162 s), `make test-ui` 24/0 (92 s). From nothing
  (`make clean-slate`, no root token): `make lab` 140 s, `make verify` 76/0
  (154 s).

## Prompt 99: clean round 1 (2026-11-12)

Committed the build first (`a1b193f`). Reviews: ponytail audit (whole repo),
the performance pass the user asked for (measured), ponytail review (the
build commit), backend audit (`api/`), security pass. 22 findings, all
fixed:

- 1: AppRole secret id never expired: `secret_id_ttl` 30 days.
- 2: The console at `https://127.0.0.1:14001` refused every write: both loopback
  origins accepted (`CONSOLE_URL` list; tested).
- 3: The run-facts join had no unit test: moved to `store.runFacts`, tested.
- 4: Dead `StatePill`. 5. Stale rate-limiter comment and default.
- 6: Mixed timestamp precision sorted wrong: facts keep milliseconds (tested).
- 7: The investigation page fetched `/api/session` with no run: split into
  `RunView`. 8. Reset printed node:sqlite's warning. 9. Internal exports.
- 10 to 13: Measured with a scratch store: 3 queries per credential took 655
  ms at 10,000 runs; now `store.credentials()` (4 queries),
  `latestRuns()`, an index on `fact(kind, at)`, the last login by `LIMIT 1`,
  secret responses filtered in SQL. Limit stated in a `shortcut:` comment.
- 14: A KV investigation said "version 21" (digits of "v2" and "1"): parsed
  with `/version (\d+)/`; the e2e test now checks the hero text.
- 15: A hung PostgreSQL query would block every later run: `query_timeout`.
- 16: Unused `write_fields`. 17. "after null s" in the story.
- 18: A run cut off by a restart said "running" forever: marked
  `interrupted` at startup (tested).
- 19: Refused console-token reads vanished: logged once per path and status.
- 20: The run id is in the API's log line.
- 21: Vault sent generated passwords to PostgreSQL in clear: TLS 1.3 with the
  lab certificate, `pg_hba.conf` accepts the network only over TLS, Vault
  `sslmode=verify-full`, the API verifies; the connect line's protocol is
  evidence ("over TLSv1.3"). Rebuilt from nothing (the connection holds the
  rotated root password): `make lab` 142 s.
- 22: The API answered on plain HTTP: no longer published; health checks go
  through the console's TLS.

Results: unit tests 52 (API) + 5, `make probe` 59/59, `make verify` 79/0
(165 s), `make test-ui` 24/0, rehearsal 56 (inside verify).

## Prompt 99: clean round 2 (2026-11-12)

Committed round 1 (`c9c2c1c`). The four reviews on the round-1 state found
three, all fixed:

- 23: The e2e setup took any answer from `/api/healthz` as healthy; with the
  API stopped, nginx answers 502 (measured). `served()` returns the status;
  setup requires 200.
- 24: `Date.parse(since() || 0)` parsed `0` as the year 2000; now no ingest
  boundary means nothing is skipped.
- 25: `npm run dev` could not run a case: the dev server's own origin is
  refused by the API's cross-site check. No make target used it: the dev
  server config and the `dev` and `preview` scripts are gone.

Results: `make verify` 79/0 (162 s), `make test-ui` 24/0, unit tests 52 + 5.

## Prompt 99: clean round 3 (2026-11-12): zero to-dos

Committed round 2 (`79bc196`). The four reviews on the round-2 state found
nothing to fix. Not to-dos, because they are recorded decisions:

- Error responses are text plus an HTTP status, without stable codes: the
  only client is this lab's console, which shows the text.
- The API holds the lab issuer's key and runs the agents: the stage-hand
  shortcut (D11, D12, `docs/security-model.md`).
- The evidence store is one SQLite file on the event loop: a `shortcut:`
  comment in `api/lib/store.js` states the measured limit (10,000 runs).

The loop ends here: `make verify` 79/0, `make test-ui` 24/0, `make probe`
59/59, `make lab` from nothing 142 s, tree clean after this commit.

## Prompt 10: Knock knock, who's there? (2026-12-09)

Design `prompts/10_knock_knock_design.md`, plan `prompts/10_knock_knock_plan.md`
(both private). The user chose to extend this lab and to apply the policy
change by rebuilding from nothing (no root token).

- Vault: `vid-ansible-platform` sets `min_wrapping_ttl = "1s"` and
  `max_wrapping_ttl = "24h"` on payments-batch's secret-id path; `list` and
  `secret-id/lookup` are gone. Unwrapped: 403 `permission denied`.
- Ansible: `people` no longer mints a secret id and removes an old plain one;
  new phase `mailbox` (11b, `make mailbox`) keeps 6 door, 2 street
  (`cidr_list` 192.0.2.0/24) and 2 once (`num_uses` 1) envelopes, 8 hours
  each, in `.secrets/approle/payments-batch/mailbox/`; it looks envelopes up
  (no token needed), drops stale ones and mints the shortfall. `make up` and
  `make stage-reset` run it; `make idempotency` converges it first (case runs
  take envelopes by design); in check mode the mint is skipped and nothing is
  dropped. `validate` looks envelopes up and never opens one; `make boundary`
  mints a one-use envelope in memory (the mailbox stays as it is) and proves
  the unwrapped refusal.
- API: `lib/mailbox.js` (take the oldest of a kind, remove it; 409 with the
  refill hint when empty, before anything reaches Vault, under the run lock);
  door steps `take:<kind>`, `inspect` (lookup with the envelope as its own
  token; the creation path must be payments-batch's), `neighbour-unwrap`,
  `unwrap`, `login`, `login-again`; outcome `refused-at-door`. `said.js` also
  drops accessors. `GET /api/cases` carries the mailbox level.
- Evidence: door facts (HMACs only) for `sys/wrapping/*` in a run and AppRole
  logins; link `knocked`; R6 (same HMAC in an earlier successful request and
  a refused one) and R7 (role named by an earlier successful login with the
  same role id HMAC; `store.runFacts` brings it).
- Console: the Cases page's door group and mailbox note, a disabled case when
  its kind is empty; the investigation's Knocked link (six-link chain), the
  "At the door" card with fingerprints, the refused verdict (case 13 adds
  what the caller was told, from the run's own record).
- Learned (probe Q10, P60 to P71): a refused unwrap or lookup leaves only a
  request entry; a CIDR refusal has audit `error: null` and its reason HMAC'd
  in `response.data.error`; a used-up and an unknown secret id answer alike
  (`invalid credentials`); `sys/wrapping/lookup` needs no token.
- Ruling: case 12 refuses at `inspect` (the visitor looks before it opens),
  not at a failed unwrap; the probe showed the same `auth.client_token` HMAC
  for a lookup with the envelope as its token.
- Learned: the VM clock drifted 77 s, 48 s and 34 s during this session's
  long runs (chrony has `makestep 1.0 -1`; drift comes in bursts under
  load). Symptoms: probe P13/P17/P18 and rehearsal J4 fail with a plain
  `permission denied` for JWTs signed on the Mac. `make clock-sync`, then
  rerun.
- Results: `make lab` from nothing 152 s (after a clock-sync); `make probe`
  78/78; unit tests 79 (API) + 10 (cases-check); `make rehearsal` 74/0;
  `make boundary` 64; `make tf-plan-all` no changes; `make verify` 79/0
  (198 s); `make test-ui` 28/28. Backup before the rebuild:
  `backups/20261209T130633Z`.

## Upgrades: make update and make upgrade (2026-12-09)

From vault_dance (`scripts/vault-update.sh`, `scripts/vault-upgrade.sh`),
without its ceremony, plugin and HSM steps. The gate differs: a throwaway
dev-mode container on the candidate (no network, in memory, its root token
on stdin only) must report the version and a licence that lists Namespaces
and Agentic IAM. A same-tag upgrade (a rebuilt image) recreates every node;
vault_dance skips nodes that already report the version. `make verify`
reads the version from the pin (it checked a fixed `2.2.1+ent`).

Validated: `make update` (2.2.2-ent is out, patch), the guards (no version,
a downgrade, a minor jump without `CONFIRM=yes`), `GATE_ONLY=1 make upgrade
VERSION=2.2.2-ent` (gate passed; gate container removed; pin unchanged),
shellcheck.

Then, at the user's request, `make upgrade VERSION=2.2.2-ent` on the lab:
48 s (gate passed, backup `backups/20261209T141737Z`, vault-2, vault-3,
step-down, vault-1, vault-s unsealed, pin moved). Afterwards on 2.2.2+ent:
`make verify` 79/0, `make probe` 78/78 (the probe now writes the running
version into `docs/capabilities.md`; it said a fixed 2.2.1), `make test-ui`
28/28. Every measured answer of 2.2.1 held on 2.2.2.

## Prompt 11: Stats (2026-12-09)

Spec `prompts/11_stats.md` (private). The user asked for a Stats tab with
"all of them, in nice graphs" and chose both halves.

- Vault: every listener has `telemetry { unauthenticated_metrics_access =
  true }`; top-level `telemetry { disable_hostname = true, usage_gauge_period
  = "1m" }`. Applied with `make down && make up`. Measured on 2.2.2: the JSON
  in-memory sink returns only the current 10 s interval; requests are
  `vault.core.handle_request` (Samples), codes
  `vault.core.response_status_code` (Counters, label `code`), Raft
  `vault.raft.commitTime` and `vault.raft.apply`, audit
  `vault.audit.log_request`, tokens `vault.token.creation` (label
  `auth_method`); `vault.expire.num_leases` only on the active node and
  vault-s; the usage gauges (`vault.token.count.by_policy`,
  `vault.identity.entity.count`) only on the active node and only in the
  interval of their minute.
- API: `lib/metrics.js` (summarize, sampler: one summary per interval, the
  newest read wins, 15 minutes, the last usage gauges per node),
  `lib/stats.js` (evidence stats, pure), `store.runs(limit)`,
  `vault.nodeMetrics`, `GET /api/stats` (the newest 100 runs, a `shortcut:`
  comment). Compose passes `MAILBOX_WANT` and `VAULT_SEAL_NODE`.
- Console: `#/stats`, `components/charts.jsx` (stacked columns, horizontal
  bars, segmented bar, meter, lines; hand-drawn SVG at the card's real
  width), `styles/charts.css` (palette validated with the dataviz script:
  categorical adjacent CVD >= 11.8; outcomes all pairs pass, worst 8.0;
  states adjacent >= 17.3).
- Learned: the first screenshot showed 20 px axis text on the wide chart (a
  scaled viewBox): charts now measure their width. The usage-gauge chart
  was empty most of the time (emitted once a minute): the sampler keeps the
  last emission. The e2e setup and teardown reset the stage, so the
  evidence half is empty after `make test-ui`.
- Results: unit tests 10 + 95 (+ web 3); `make test-ui` 33/33 (axe 0 on
  Stats, desktop and phone); `make verify` 83/0 (209 s; the first run lost
  its rehearsal when the VM fell 735 s behind; clock-sync, rerun green);
  `make lint` clean.
