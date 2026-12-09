// pages/Cases.jsx: the cases of config/cases.json, grouped by how the caller
// proves who it is, then the door (prompt 10). Run sends only the case
// number: the API takes the path, the RAR and the purpose from the case (D12).
import { useState } from 'react';
import { Play } from 'lucide-react';
import { call } from '../api.js';
import { useResource } from '../hooks.js';
import { useAuth, SignInNotice, ErrorNotice, Mono } from '../components/ui.jsx';
import { Hero, FlowChip } from '../components/evidence.jsx';

const GROUPS = [
  { flow: 'human', title: 'A person', text: 'Noor signs in through userpass; Vault resolves her entity.' },
  { flow: 'agent_autonomous', title: 'An agent acting as itself', text: 'The ledger agent presents a JWT from the lab issuer; Vault needs its Agent Registry record and the RAR in the token.' },
  { flow: 'agent_obo', title: 'An agent acting for a person', text: "Noor's delegation token names her as subject and the finance agent as actor. Her baseline, the agent's ceiling and the RAR must all allow it." },
  { flow: 'workload', title: 'A workload', text: 'payments-batch opens a wrapped secret id from its mailbox and logs in with AppRole; the secret id carries its labels.' },
  { chapter: 'door', flow: 'workload', title: "Before the secret: who's at the door?", text: 'Knock knock. Ansible, the doorman, leaves payments-batch wrapped secret ids in a mailbox and never sees one. Vault asks who is there (the role id) and for proof (the secret id), then opens the door or keeps it shut.' },
];
const inGroup = (g) => (k) => k.flow === g.flow && (k.chapter || null) === (g.chapter || null);
const ANSWER = { allowed: 'allow it', denied: 'deny it', 'refused-at-door': 'keep the door shut' };
const kindOf = (k) => (k.steps || []).find((s) => s.startsWith('take:'))?.slice(5) || null;

export default function Cases() {
  const me = useAuth();
  const c = useResource('cases', '/api/cases');
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const run = async (id) => {
    setBusy(id);
    setError(null);
    try {
      const r = await call(`Run case ${id}`, `/api/cases/${id}/run`, { method: 'POST' });
      window.location.hash = `#/run/${r.run.id}`;
    } catch (e) {
      setError(e);
      c.reload();
    } finally {
      setBusy(null);
    }
  };
  const cases = c.data?.cases || [];
  const box = c.data?.mailbox || null;
  return (
    <>
      <Hero
        kicker="Three ways to prove who you are, two kinds of secret"
        title="Run a case and follow the secret from the request to its use."
        lede="Every case makes real requests with the principal's own credential. Vault decides; nothing on these pages simulates its answer."
      />
      {!me.signedIn && <SignInNotice />}
      <ErrorNotice error={error} title="The case did not run" />
      {me.signedIn &&
        GROUPS.map((g) => (
          <section key={g.chapter || g.flow} className="vg-card stack" aria-labelledby={`g-${g.chapter || g.flow}`}>
            <div className="card-head">
              <h3 id={`g-${g.chapter || g.flow}`}>{g.title}</h3>
              <FlowChip flow={g.flow} />
            </div>
            <p className="explain">{g.text}</p>
            {g.chapter === 'door' && box && (
              <p className="mailbox" role="status">
                Mailbox: {box.door} door, {box.street} street, {box.once} once {box.door + box.street + box.once === 1 ? 'envelope' : 'envelopes'} left. Each knock takes one; <Mono>make up</Mono> or <Mono>make stage-reset</Mono> refills it.
              </p>
            )}
            <ul className="case-list">
              {cases
                .filter(inGroup(g))
                .map((k) => (
                  <li key={k.id} className="case">
                    <span className="case__num num">{k.id}</span>
                    <div className="case__body">
                      <strong>{k.title}</strong>
                      <span className="dim">
                        <Mono>{k.secret_path}</Mono>, purpose <Mono>{k.purpose}</Mono>
                        {kindOf(k) ? <>, a <Mono>{kindOf(k)}</Mono> envelope</> : ''}, Vault should {ANSWER[k.expect.vault] || k.expect.vault}
                        {k.expect.deniedBy ? ` (by the ${k.expect.deniedBy === 'rar' ? 'RAR' : k.expect.deniedBy})` : ''}
                      </span>
                      {kindOf(k) && box && box[kindOf(k)] === 0 && <span className="said-status bad">No {kindOf(k)} envelope left: make up or make stage-reset refills the mailbox.</span>}
                      {k.last_run && (
                        <a className="case__last" href={`#/run/${k.last_run.id}`}>
                          Last run {new Date(k.last_run.started_at).toLocaleTimeString()}: {k.last_run.outcome || 'running'}
                        </a>
                      )}
                    </div>
                    <button type="button" className="primary-button" onClick={() => run(k.id)} disabled={busy !== null || Boolean(kindOf(k) && box && box[kindOf(k)] === 0)}>
                      <Play size={13} aria-hidden="true" /> {busy === k.id ? 'Running' : `Run case ${k.id}`}
                    </button>
                  </li>
                ))}
            </ul>
          </section>
        ))}
    </>
  );
}
