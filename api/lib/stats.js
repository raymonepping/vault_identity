// lib/stats.js: the "What happened" half of the Stats page (prompt 11), from
// what the evidence store already holds. Pure: server.js gathers the inputs
// (Vault's recorded answers, the runs, their investigations, the
// credentials, the mailbox) and this file only counts.
//
//   answers      [{ at, outcome: allowed|denied|refused, reason?, who, flow }]
//   runs         [{ case_id, title, outcome }]
//   invs         [{ chain: [{ link, state }], door: { attempts: [{ op, ok }] } | null }]
//   credentials  [{ at, sessions, ended }]
//   mailbox      { have: { kind: n }, want: { kind: n } }

const SIZES = [60_000, 5 * 60_000, 15 * 60_000, 3_600_000, 6 * 3_600_000, 86_400_000];
const MAX_BUCKETS = 30;
const LINKS = ['knocked', 'requested', 'decided', 'issued', 'used', 'ended'];
const STATES = ['Confirmed', 'Correlated', 'Partial', 'Unmatched', 'Unknown'];
const KINDS = ['door', 'street', 'once'];

// The smallest bucket that covers the span in at most 30 buckets.
export function bucketMs(spanMs) {
  return SIZES.find((s) => Math.ceil((spanMs + 1) / s) <= MAX_BUCKETS) || SIZES.at(-1);
}

function overTime(answers, now) {
  if (!answers.length) return { bucket_ms: SIZES[0], buckets: [] };
  const first = Math.min(...answers.map((a) => Date.parse(a.at)));
  const size = bucketMs(now - first);
  const end = Math.floor(now / size) * size;
  const start = Math.max(Math.floor(first / size) * size, end - (MAX_BUCKETS - 1) * size);
  const buckets = [];
  for (let t = start; t <= end; t += size) buckets.push({ start: new Date(t).toISOString(), allowed: 0, refused: 0, denied: 0 });
  for (const a of answers) {
    const i = Math.floor((Date.parse(a.at) - start) / size);
    if (i >= 0 && i < buckets.length) buckets[i][a.outcome] += 1;
  }
  return { bucket_ms: size, buckets };
}

export function evidenceStats({ answers, runs, invs, credentials, mailbox, windowSeconds, now = Date.now() }) {
  const askers = new Map();
  const reasons = new Map();
  for (const a of answers) {
    const r = askers.get(a.who) || { who: a.who, flow: a.flow, allowed: 0, refused: 0, denied: 0 };
    r[a.outcome] += 1;
    askers.set(a.who, r);
    if (a.outcome !== 'allowed') reasons.set(a.reason || 'not in the record', (reasons.get(a.reason || 'not in the record') || 0) + 1);
  }

  const cred = { issued: credentials.length, used: 0, unused: 0, waiting: 0, active: 0, ended: 0 };
  for (const c of credentials) {
    if (c.sessions > 0) cred.used += 1;
    else if (now - Date.parse(c.at) >= windowSeconds * 1000) cred.unused += 1;
    else cred.waiting += 1;
    cred[c.ended ? 'ended' : 'active'] += 1;
  }

  const links = new Map();
  const steps = new Map();
  let knocks = 0;
  for (const inv of invs) {
    for (const l of inv.chain || []) {
      const row = links.get(l.link) || { link: l.link, ...Object.fromEntries(STATES.map((s) => [s, 0])), na: 0 };
      if (STATES.includes(l.state)) row[l.state] += 1;
      else row.na += 1;
      links.set(l.link, row);
    }
    for (const a of inv.door?.attempts || []) {
      knocks += 1;
      const row = steps.get(a.op) || { op: a.op, opened: 0, shut: 0 };
      row[a.ok ? 'opened' : 'shut'] += 1;
      steps.set(a.op, row);
    }
  }

  const byCase = new Map();
  for (const r of runs) {
    const row = byCase.get(r.case_id) || { case_id: r.case_id, title: r.title, allowed: 0, refused: 0, denied: 0, other: 0 };
    const k = r.outcome === 'refused-at-door' ? 'refused' : ['allowed', 'denied'].includes(r.outcome) ? r.outcome : 'other';
    row[k] += 1;
    byCase.set(r.case_id, row);
  }

  return {
    tiles: { runs: runs.length, decisions: answers.length, refusals: answers.filter((a) => a.outcome !== 'allowed').length, issued: cred.issued, used: cred.used, knocks },
    answers: overTime(answers, now),
    askers: [...askers.values()].sort((a, b) => b.allowed + b.refused + b.denied - (a.allowed + a.refused + a.denied) || a.who.localeCompare(b.who)),
    reasons: [...reasons].map(([reason, n]) => ({ reason, n })).sort((a, b) => b.n - a.n || a.reason.localeCompare(b.reason)),
    credentials: cred,
    links: LINKS.filter((l) => links.has(l)).map((l) => links.get(l)),
    door: {
      steps: [...steps.values()].sort((a, b) => a.op.localeCompare(b.op)),
      mailbox: KINDS.map((kind) => ({ kind, have: mailbox.have[kind] ?? 0, want: mailbox.want[kind] ?? 0 })),
    },
    runs_by_case: [...byCase.values()].sort((a, b) => a.case_id - b.case_id),
  };
}
