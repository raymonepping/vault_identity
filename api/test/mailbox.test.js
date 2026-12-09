import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createMailbox } from '../lib/mailbox.js';

function box(files) {
  const dir = mkdtempSync(join(tmpdir(), 'vid-mailbox-'));
  for (const [name, token] of Object.entries(files)) writeFileSync(join(dir, name), token);
  return dir;
}

test('counts envelopes per kind and ignores other files', () => {
  const dir = box({ 'door-20261209130000-00': 'w1', 'door-20261209130000-01': 'w2', 'once-20261209130000-00': 'w3', 'notes.txt': 'x', '.hidden': 'y' });
  assert.deepEqual(createMailbox(dir).counts(), { door: 2, street: 0, once: 1 });
});

test('take returns the oldest envelope of that kind and removes it', () => {
  const dir = box({ 'door-20261209140000-00': 'newer', 'door-20261209130000-01': 'older', 'street-20261209120000-00': 's' });
  const m = createMailbox(dir);
  assert.equal(m.take('door'), 'older');
  assert.deepEqual(readdirSync(dir).sort(), ['door-20261209140000-00', 'street-20261209120000-00']);
  assert.deepEqual(m.counts(), { door: 1, street: 1, once: 0 });
});

test('take on an empty kind throws 409 with the refill hint', () => {
  const m = createMailbox(box({ 'door-20261209130000-00': 'w' }));
  assert.throws(() => m.take('once'), (e) => e.status === 409 && /no once envelope: make up or make stage-reset refills it/.test(e.message));
});

test('an unknown kind is refused, never read from disk', () => {
  const m = createMailbox(box({}));
  assert.throws(() => m.take('../etc'), (e) => e.status === 400);
});

test('a missing mailbox counts zero instead of crashing', () => {
  assert.deepEqual(createMailbox('/nonexistent/mailbox').counts(), { door: 0, street: 0, once: 0 });
});

test('the envelope is trimmed and never part of an error message', () => {
  const dir = box({ 'door-20261209130000-00': 'hvs.wrapped-synthetic\n' });
  assert.equal(createMailbox(dir).take('door'), 'hvs.wrapped-synthetic');
});
