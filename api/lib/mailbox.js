// lib/mailbox.js: payments-batch's mailbox (prompt 10). Ansible (the
// doorman, phase mailbox) drops one wrapped secret id per file, named
// <kind>-<yyyymmddhhmmss>-<nn>; the file holds only the wrapping token. A
// knock takes the oldest envelope of its kind and removes it, so an envelope
// is never offered twice. The envelope itself never leaves lib/cases.js.
import { readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { CaseError } from './cases.js';

export const KINDS = ['door', 'street', 'once'];
const NAME = /^(door|street|once)-\d{14}-\d{2}$/;

export function createMailbox(dir) {
  const names = () => {
    try {
      return readdirSync(dir).filter((n) => NAME.test(n)).sort();
    } catch {
      return []; // no mailbox mounted: nothing to take
    }
  };
  return {
    counts() {
      const out = Object.fromEntries(KINDS.map((k) => [k, 0]));
      for (const n of names()) out[n.split('-')[0]] += 1;
      return out;
    },
    take(kind) {
      if (!KINDS.includes(kind)) throw new CaseError(400, `unknown envelope kind ${kind}`);
      const name = names().find((n) => n.startsWith(`${kind}-`));
      if (!name) throw new CaseError(409, `the mailbox has no ${kind} envelope: make up or make stage-reset refills it`);
      const file = join(dir, name);
      const token = readFileSync(file, 'utf8').trim();
      rmSync(file);
      return token;
    },
  };
}
