// pages/Stats.jsx: the statistics (prompt 11). Two sources, kept apart:
// "What happened" counts the evidence store (Vault's audit log, PostgreSQL's
// log, the case runs); "How Vault is doing" draws Vault's own telemetry
// (/v1/sys/metrics on every node, one summary per 10 s interval, 15 minutes).
// Refreshes every 10 s.
import { useAuth, SignInNotice, ErrorNotice, Loading, Mono } from '../components/ui.jsx';
import { Hero } from '../components/evidence.jsx';
import { ChartCard, StackedColumns, HBars, Segmented, Meter, LineChart, Legend, fmt, clock } from '../components/charts.jsx';
import { useResource } from '../hooks.js';

const OUTCOMES = [
  { key: 'allowed', label: 'allowed', color: 'var(--viz-allowed)' },
  { key: 'refused', label: 'refused at the door', color: 'var(--viz-refused)' },
  { key: 'denied', label: 'denied', color: 'var(--viz-denied)' },
];
const STATES = [
  { key: 'Confirmed', label: 'Confirmed', color: 'var(--viz-confirmed)' },
  { key: 'Correlated', label: 'Correlated', color: 'var(--viz-correlated)' },
  { key: 'Partial', label: 'Partial', color: 'var(--viz-partial)' },
  { key: 'Unmatched', label: 'Unmatched', color: 'var(--viz-unmatched)' },
  { key: 'Unknown', label: 'Unknown', color: 'var(--viz-unknown)' },
  { key: 'na', label: 'not applicable', color: 'var(--viz-na)' },
];
const NODES = [
  { key: 'vault-1', label: 'vault-1', color: 'var(--viz-1)' },
  { key: 'vault-2', label: 'vault-2', color: 'var(--viz-2)' },
  { key: 'vault-3', label: 'vault-3', color: 'var(--viz-3)' },
  { key: 'vault-s', label: 'vault-s (seal)', color: 'var(--viz-4)' },
];
const LINK_TEXT = { knocked: 'Knocked', requested: 'Requested', decided: 'Decided', issued: 'Issued', used: 'Used', ended: 'Ended' };
const OP_TEXT = { lookup: 'looked at the envelope', unwrap: 'opened the envelope', login: 'logged in' };
const FLOW_TEXT = { human: 'person', workload: 'workload', agent_autonomous: 'agent, as itself', agent_obo: 'agent, for a person' };

const bucketLabel = (iso, ms) => (ms >= 86_400_000 ? new Date(iso).toLocaleDateString() : new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
const sumMaps = (maps) => maps.reduce((acc, m) => {
  for (const [k, v] of Object.entries(m || {})) acc[k] = (acc[k] || 0) + v;
  return acc;
}, {});

function WhatHappened({ e, runs }) {
  const t = e.tiles;
  const noRuns = t.runs === 0 ? 'No case has run since the last stage reset. Run one on the Cases page.' : null;
  return (
    <>
      <h2 className="stats-section-h">What happened</h2>
      <p className="stats-section-sub">
        Counted from the evidence store: Vault's audit log, PostgreSQL's log and the case runs ({runs.considered} runs{runs.considered >= runs.cap ? `, the newest ${runs.cap}` : ''}). Vault decides; nothing here is simulated.
      </p>

      <ChartCard id="st-answers" title="Vault's answers over time" sub={`per ${e.answers.bucket_ms >= 3_600_000 ? `${e.answers.bucket_ms / 3_600_000} h` : `${e.answers.bucket_ms / 60_000} min`}`}
        legend={OUTCOMES} empty={e.answers.buckets.length ? null : 'No Vault answer recorded yet.'}
        table={{ head: ['From', ...OUTCOMES.map((o) => o.label)], rows: e.answers.buckets.map((b) => [bucketLabel(b.start, e.answers.bucket_ms), ...OUTCOMES.map((o) => b[o.key])]) }}>
        <StackedColumns label="Vault's answers over time, by outcome" series={OUTCOMES}
          data={e.answers.buckets.map((b) => ({ label: bucketLabel(b.start, e.answers.bucket_ms), values: b }))} />
      </ChartCard>

      <div className="grid-2">
        <ChartCard id="st-askers" title="Who asked" sub="every recorded request for a secret, and every knock" legend={OUTCOMES} empty={e.askers.length ? null : 'Nobody has asked yet.'}
          table={{ head: ['Who', 'Flow', ...OUTCOMES.map((o) => o.label)], rows: e.askers.map((a) => [a.who, FLOW_TEXT[a.flow] || a.flow || '–', a.allowed, a.refused, a.denied]) }}>
          <HBars series={OUTCOMES} rows={e.askers.map((a) => ({ label: a.who, values: a }))} />
        </ChartCard>
        <ChartCard id="st-reasons" title="Why Vault said no" sub="Vault's own words" empty={e.reasons.length ? null : 'Vault has not refused anything yet.'}
          table={{ head: ['Reason', 'Times'], rows: e.reasons.map((r) => [r.reason, r.n]) }}>
          <HBars series={[{ key: 'n', label: 'times', color: 'var(--viz-denied)' }]} rows={e.reasons.map((r) => ({ label: r.reason, values: r }))} />
        </ChartCard>
      </div>

      <div className="grid-2">
        <ChartCard id="st-creds" title="What happened to the credentials" sub="dynamic PostgreSQL credentials Vault issued" empty={e.credentials.issued ? null : 'No credential issued yet.'}
          table={{ head: ['', 'Credentials'], rows: [['issued', e.credentials.issued], ['used (a session observed)', e.credentials.used], ['not used in the window', e.credentials.unused], ['still inside the window', e.credentials.waiting], ['lease active', e.credentials.active], ['lease ended', e.credentials.ended]] }}>
          <Legend items={[
            { key: 'used', label: 'used', color: 'var(--viz-confirmed)', value: e.credentials.used },
            { key: 'waiting', label: 'inside the window', color: 'var(--viz-partial)', value: e.credentials.waiting },
            { key: 'unused', label: 'not used', color: 'var(--viz-unmatched)', value: e.credentials.unused },
          ]} />
          <Segmented label="Issued credentials by use" parts={[
            { key: 'used', label: 'used', n: e.credentials.used, color: 'var(--viz-confirmed)' },
            { key: 'waiting', label: 'inside the window', n: e.credentials.waiting, color: 'var(--viz-partial)' },
            { key: 'unused', label: 'not used', n: e.credentials.unused, color: 'var(--viz-unmatched)' },
          ]} />
          <Legend items={[
            { key: 'active', label: 'lease active', color: 'var(--viz-correlated)', value: e.credentials.active },
            { key: 'ended', label: 'lease ended', color: 'var(--viz-na)', value: e.credentials.ended },
          ]} />
          <Segmented label="Issued credentials by lease" parts={[
            { key: 'active', label: 'lease active', n: e.credentials.active, color: 'var(--viz-correlated)' },
            { key: 'ended', label: 'lease ended', n: e.credentials.ended, color: 'var(--viz-na)' },
          ]} />
        </ChartCard>
        <ChartCard id="st-door" title="At the door" sub="payments-batch's knocks and its mailbox"
          table={{ head: ['', 'Opened', 'Shut'], rows: e.door.steps.map((s) => [OP_TEXT[s.op] || s.op, s.opened, s.shut]).concat(e.door.mailbox.map((m) => [`mailbox: ${m.kind} envelopes`, `${m.have} of ${m.want}`, '–'])) }}>
          {e.door.steps.length ? (
            <>
              <Legend items={[{ key: 'opened', label: 'opened', color: 'var(--viz-allowed)' }, { key: 'shut', label: 'shut', color: 'var(--viz-denied)' }]} />
              <HBars series={[{ key: 'opened', label: 'opened', color: 'var(--viz-allowed)' }, { key: 'shut', label: 'shut', color: 'var(--viz-denied)' }]}
                rows={e.door.steps.map((s) => ({ label: OP_TEXT[s.op] || s.op, values: s }))} />
            </>
          ) : (
            <p className="dim viz-empty">No knock yet: cases 9 and 11 to 14 knock.</p>
          )}
          <div className="viz-meters">
            {e.door.mailbox.map((m) => <Meter key={m.kind} label={m.kind} have={m.have} want={m.want} color="var(--viz-correlated)" />)}
          </div>
        </ChartCard>
      </div>

      <ChartCard id="st-links" title="How strong the evidence is, link by link" sub={`over ${runs.considered} runs`} legend={STATES} empty={e.links.length ? null : noRuns}
        table={{ head: ['Link', ...STATES.map((s) => s.label)], rows: e.links.map((l) => [LINK_TEXT[l.link] || l.link, ...STATES.map((s) => l[s.key])]) }}>
        <HBars series={STATES} rows={e.links.map((l) => ({ label: LINK_TEXT[l.link] || l.link, values: l }))} />
      </ChartCard>

      <ChartCard id="st-cases" title="Runs per case" sub="by the outcome the run recorded" legend={OUTCOMES} empty={e.runs_by_case.length ? null : noRuns}
        table={{ head: ['Case', ...OUTCOMES.map((o) => o.label), 'other'], rows: e.runs_by_case.map((r) => [`${r.case_id}. ${r.title}`, r.allowed, r.refused, r.denied, r.other]) }}>
        <HBars series={OUTCOMES} rows={e.runs_by_case.map((r) => ({ label: `${r.case_id}. ${r.title}`, values: r }))} />
      </ChartCard>
    </>
  );
}

function HowVaultIsDoing({ v }) {
  const nodes = NODES.filter((n) => v.series[n.key]);
  const line = (pick) => nodes.map((n) => ({ ...n, points: v.series[n.key].map((s) => ({ t: Date.parse(s.interval), v: pick(s) })) }));
  const latest = (n) => v.series[n]?.at(-1) || null;
  const all = nodes.flatMap((n) => v.series[n.key]);
  const codes = Object.entries(sumMaps(all.map((s) => s.status))).sort(([a], [b]) => a.localeCompare(b));
  const created = Object.entries(sumMaps(all.map((s) => s.tokens_created))).sort((a, b) => b[1] - a[1]);
  // The freshest usage gauges any node emitted (the active one; once a minute).
  const usage = Object.values(v.usage || {}).filter(Boolean).sort((a, b) => b.interval.localeCompare(a.interval))[0] || null;
  const policies = (usage?.tokens_by_policy || []).filter((p) => p.n > 0).sort((a, b) => b.n - a.n);
  const entities = usage?.entities || [];
  const span = `${v.window_s / 60} minutes, one point per 10 s interval`;
  // A table row per interval any node reported, a column per node.
  const rowsOf = (pick, digits = 0) => {
    const times = [...new Set(all.map((s) => s.interval))].sort();
    return times.map((t) => [clock(t), ...nodes.map((n) => fmt(pick(v.series[n.key].find((s) => s.interval === t)), digits))]);
  };
  const empty = all.length ? null : 'No sample yet: the API reads every node every 5 seconds.';
  const roleOf = (n, s) => (n === 'vault-s' ? 'seal Vault' : s?.gauges.active ? 'active' : 'standby');
  return (
    <>
      <h2 className="stats-section-h">How Vault is doing</h2>
      <p className="stats-section-sub">
        Vault's own telemetry: <Mono>/v1/sys/metrics</Mono> on each node, read without a token every {v.sampled_every_s} s and kept for the last {span}.
      </p>

      <ChartCard id="st-nodes" title="The nodes, now" sub="the latest interval of each node"
        table={{ head: ['Node', 'Role', 'Leases', 'In flight', 'Goroutines', 'Memory', 'Autopilot'], rows: nodes.map((n) => { const s = latest(n.key); return [n.label, roleOf(n.key, s), fmt(s?.gauges.leases), fmt(s?.gauges.in_flight), fmt(s?.gauges.goroutines), s?.gauges.alloc_bytes ? `${fmt(s.gauges.alloc_bytes / 1_048_576)} MiB` : '–', s?.gauges.autopilot_healthy === null || s?.gauges.autopilot_healthy === undefined ? '–' : `${s.gauges.autopilot_healthy ? 'healthy' : 'unhealthy'}, tolerates ${s.gauges.failure_tolerance} failure(s)`]; }) }}>
        <dl className="hero-tiles stats-node-tiles">
          {nodes.map((n) => {
            const s = latest(n.key);
            const st = v.status[n.key];
            return (
              <div key={n.key} className="vg-tile">
                <dt className="vg-tile__label">
                  <span className="node-state">
                    <span className="viz-key viz-key--rect" style={{ '--c': n.color }} aria-hidden="true" />
                    {n.label}, {st?.reachable === false ? 'unreachable' : roleOf(n.key, s)}
                  </span>
                </dt>
                <dd className="vg-tile__value">{s?.gauges.leases === null || s?.gauges.leases === undefined ? 'standby' : fmt(s.gauges.leases)}</dd>
                <dd className="dim">{s?.gauges.leases === null || s?.gauges.leases === undefined ? 'only the active node counts leases' : 'leases'}, {fmt(s?.gauges.goroutines)} goroutines, {s?.gauges.alloc_bytes ? `${fmt(s.gauges.alloc_bytes / 1_048_576)} MiB` : '–'}</dd>
              </div>
            );
          })}
        </dl>
      </ChartCard>

      <ChartCard id="st-requests" title="Requests handled" sub="per 10 s interval" legend={nodes} legendShape="line" empty={empty}
        table={{ head: ['Interval', ...nodes.map((n) => n.label)], rows: rowsOf((s) => s?.requests.count) }}>
        <LineChart label="Requests handled per 10 s interval, per node" series={line((s) => s.requests.count)} />
      </ChartCard>

      <div className="grid-2">
        <ChartCard id="st-latency" title="Request time" sub="mean per interval, ms" legend={nodes} legendShape="line" empty={empty}
          table={{ head: ['Interval', ...nodes.map((n) => n.label)], rows: rowsOf((s) => s?.requests.mean_ms, 2) }}>
          <LineChart label="Mean request time per interval, per node, in milliseconds" unit=" ms" digits={2} series={line((s) => s.requests.mean_ms)} />
        </ChartCard>
        <ChartCard id="st-raft" title="Raft commit time" sub="mean per interval, ms; only a leader commits" legend={nodes} legendShape="line" empty={empty}
          table={{ head: ['Interval', ...nodes.map((n) => n.label)], rows: rowsOf((s) => s?.raft.commit_ms, 2) }}>
          <LineChart label="Raft commit time per interval, per node, in milliseconds" unit=" ms" digits={2} series={line((s) => s.raft.commit_ms)} />
        </ChartCard>
      </div>

      <div className="grid-2">
        <ChartCard id="st-audit" title="Audit write time" sub="mean per interval, ms: every request waits for its audit entry" legend={nodes} legendShape="line" empty={empty}
          table={{ head: ['Interval', ...nodes.map((n) => n.label)], rows: rowsOf((s) => s?.audit_ms, 3) }}>
          <LineChart label="Audit write time per interval, per node, in milliseconds" unit=" ms" digits={3} series={line((s) => s.audit_ms)} />
        </ChartCard>
        <ChartCard id="st-codes" title="Response codes" sub="all nodes, the whole window" empty={codes.length ? null : 'No response in the window yet.'}
          table={{ head: ['Code', 'Responses'], rows: codes.map(([c, n]) => [c, n]) }}>
          <HBars series={[{ key: 'n', label: 'responses', color: 'var(--viz-1)' }]} rows={codes.map(([c, n]) => ({ label: `HTTP ${c}`, values: { n } }))} />
        </ChartCard>
      </div>

      <div className="grid-2">
        <ChartCard id="st-tokens" title="Tokens created" sub="by auth method, the whole window" empty={created.length ? null : 'No token created in the window.'}
          table={{ head: ['Auth method', 'Tokens'], rows: created.map(([m, n]) => [m, n]) }}>
          <HBars series={[{ key: 'n', label: 'tokens', color: 'var(--viz-1)' }]} rows={created.map(([m, n]) => ({ label: m, values: { n } }))} />
        </ChartCard>
        <ChartCard id="st-policies" title="Live tokens by policy" sub={`usage gauges${usage ? ` of ${clock(usage.interval)}` : ''}, every minute${entities.length ? `; entities: ${entities.map((x) => `${x.n} in ${x.namespace}`).join(', ')}` : ''}`}
          empty={policies.length ? null : 'The usage gauges arrive within a minute of a start.'}
          table={{ head: ['Namespace', 'Policy', 'Tokens'], rows: policies.map((p) => [p.namespace, p.policy, p.n]) }}>
          <HBars series={[{ key: 'n', label: 'tokens', color: 'var(--viz-1)' }]} rows={policies.map((p) => ({ label: `${p.namespace}/${p.policy}`, values: p }))} />
        </ChartCard>
      </div>
    </>
  );
}

export default function Stats() {
  const me = useAuth();
  const st = useResource('stats', '/api/stats', { intervalMs: 10_000 });
  const d = st.data;
  const t = d?.evidence.tiles;
  return (
    <>
      <Hero kicker="Two sources, kept apart" title="What happened, and how Vault is doing."
        lede="The evidence store counts what Vault decided and what was used. Vault's own telemetry shows how the nodes carried it. Refreshes every 10 seconds.">
        <dl className="hero-tiles">
          {[['Case runs', t?.runs], ['Vault answers', t?.decisions], ['Refusals', t?.refusals], ['Credentials issued', t?.issued], ['Credentials used', t?.used], ['Knocks', t?.knocks]].map(([label, value]) => (
            <div key={label} className="vg-tile">
              <dt className="vg-tile__label">{label}</dt>
              <dd className="vg-tile__value">{value === undefined ? '–' : fmt(value)}</dd>
            </div>
          ))}
        </dl>
      </Hero>
      {!me.signedIn && <SignInNotice />}
      {me.signedIn && st.error && <ErrorNotice error={st.error} title="No statistics" />}
      {me.signedIn && !d && !st.error && <Loading label="Counting" />}
      {me.signedIn && d && (
        <>
          <WhatHappened e={d.evidence} runs={{ considered: d.runs_considered, cap: d.runs_cap }} />
          <HowVaultIsDoing v={d.vault} />
        </>
      )}
    </>
  );
}
