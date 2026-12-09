# DESIGN.md: vault_identity console

The Identity Observatory follows **Vault daylight glass**, the house system for
every Vault project (canonical implementation: Arcanium; contract: the
`vault-ui-design` skill). Light frosted panes, black ink, one dark ink hero per
page, strong status colours that hold WCAG AA. This file states only what
vault_identity adds or decides on top of it.

## Stack

- React 19 + Vite 8 + Tailwind v4 (`web/`), served by nginx over TLS 1.3 with
  the lab CA's listener certificate (`make gen-certs`).
- `web/src/styles/vault-glass.css` is the skill's file, unchanged;
  `shell.css` is vault_codex's copy. Shared layout in `app.css`; this
  console's own pieces (the chain, lanes, chips, cases, the access story) in
  `evidence.css`, tokens only.
- Fonts: Hanken Grotesk Variable and JetBrains Mono Variable via
  `@fontsource-variable`, bundled, no external requests. Mono only for
  identifiers: entity ids, paths, lease ids, database users, policy names.
- Icons: `lucide-react`. No emoji.
- CSP `style-src 'self'` and `script-src 'self'`: no inline styles or scripts.

## Observatory

- **An investigation, not a dashboard.** The memorable element is the
  **evidence chain**: five panes (Requested, Decided, Issued, Used, Ended;
  a workload's chain starts with a sixth, Knocked),
  each with its evidence state and its source, joined by a line whose style
  says how strong the join is: solid green Confirmed, dashed blue
  Correlated, dotted amber Partial, a short red dash Unmatched, dotted grey
  Unknown, no line for a link the secret kind does not have.
- **Evidence states on the system's pills** (text on its own tint is AA):
  Confirmed healthy, Correlated approved, Partial pending, Unmatched
  rejected, Unknown manual. "Not applicable" is dim text, not a pill.
- **The hero carries the principals.** On an investigation the ink pane
  holds three lanes: who initiated, who executed (only when an agent acted for
  a person), and the target. Entity ids in mono under each name.
- **Configured beside recorded, never merged.** The decision panel lists what
  Vault recorded (outcome, error verbatim, granting policies, RAR, JWT id,
  purpose) above what was configured (baseline, ceiling, the RAR the issuer
  put in). A configured ceiling is not shown as evaluated unless Vault named
  it.
- **Declared and observed are labels.** Application events and labels carry an
  amber "declared" tag; facts from Vault and PostgreSQL say "observed".
- **The door.** A workload's investigation has an "At the door" card: each
  knock with its actor, an opened or shut pill, and the HMAC fingerprint
  (first 8 hex, mono) so two knocks with one envelope match on screen. The
  Cases page shows the mailbox level in a faint blue note.
- **Charts (Stats).** Hand-drawn SVG and CSS, no chart library, by the
  dataviz method: palettes validated on the glass card surface
  (`web/src/styles/charts.css` names the checks), one colour per node
  (vault-1, vault-2, vault-3, vault-s) that never changes, outcomes in the
  order allowed, refused at the door, denied, evidence states in their pill
  colours. Bars at most 24 px with a 4 px rounded data end and 2 px gaps;
  2 px lines with ringed end dots; a hairline solid grid. A legend for two
  or more series, a tooltip on hover and on keyboard focus, and a "Show the
  numbers" table under every chart, so no value needs a tooltip or colour.
  SVG is drawn at the card's real width so axis text keeps its size.
- **Every fact opens its record.** The access story is a numbered sequence;
  each line opens the raw source record in a drawer, exactly as read.
- **Copy.** Plain verbs, sentence case, no all-caps eyebrows written by hand,
  no arrows on buttons. Negatives are exact ("no matching connection observed
  in this 60 s telemetry window"), never "never used".

## Pages

| Page | Route | Shows |
| --- | --- | --- |
| Overview | `#/overview` | The guiding question; the four questions of input/01.md (requesters, consumers, active credentials, what deserves a look) |
| Cases | `#/cases` | The cases grouped by how the caller proves who it is, then the door (11 to 14) with the mailbox level; Run sends only the case number |
| Investigation | `#/run/<id>` | Lanes, the chain, at the door (workload cases), the decision panel, the access story, the raw record drawer; polls every 3 s until settled |
| Identities | `#/identities` | Entities, their doors (aliases), Agent Registry owner and ceiling, the AppRole role |
| Secrets | `#/secrets` | KV labels (declared), the database role, every credential issued with its sessions and lease state |
| Timeline | `#/timeline` | Every fact, newest first, filter by source, cursor paging |
| Stats | `#/stats` | What happened (the evidence store: answers over time, who asked, why Vault said no, credentials, the door, evidence strength per link, runs per case) and how Vault is doing (`/v1/sys/metrics` per node: requests, request time, Raft commit time, audit write time, response codes, tokens created, live tokens by policy) |

## Verification

`make test-ui` (Playwright, 33 tests): axe WCAG 2.1 AA with zero violations
on every page at 1440x900 and 390x844 and on the signed-out form, TLS and
CSP, no KV value in any bundle or in `/api/cases`, a foreign-origin write and
a run with parameters refused, cases 1, 6, 7 and 9 run from the UI with
the states the brief expects (case 9 waits out its window), and the door:
the mailbox level and cases 11, 12 and 13, and the Stats page (a refusal
in Vault's words, telemetry from every node with its table view, a tooltip
on keyboard focus).
`make screenshots` refreshes `docs/screenshots/`.
