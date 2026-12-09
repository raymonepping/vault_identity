import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { check } from './cases-check.js';

const doc = () => JSON.parse(readFileSync(new URL('../config/cases.json', import.meta.url)));

test('the shipped cases are valid', () => {
  assert.deepEqual(check(doc()), []);
});

test('a wildcard RAR path is refused', () => {
  const d = doc();
  d.cases[2].rar[0].path = 'kv/data/finance/*';
  assert.match(check(d).join(), /no wildcard/);
});

test('an OBO case without a subject is refused', () => {
  const d = doc();
  delete d.cases[4].subject;
  assert.match(check(d).join(), /needs a known subject/);
});

test('a denied case cannot expect use', () => {
  const d = doc();
  d.cases[6].expect.use = 'Correlated';
  assert.match(check(d).join(), /no use/);
});

test('a human case cannot carry RAR', () => {
  const d = doc();
  d.cases[0].rar = [];
  assert.match(check(d).join(), /agent cases carry rar/);
});

test('only the workload takes an envelope', () => {
  const d = doc();
  d.cases[0].steps = ['take:door', 'read'];
  assert.match(check(d).join(), /only a workload knocks/);
});

test('a workload case knocks before it asks for anything', () => {
  const d = doc();
  d.cases.find((c) => c.id === 9).steps = ['creds'];
  assert.match(check(d).join(), /must start with take/);
});

test('an unknown envelope kind is refused', () => {
  const d = doc();
  d.cases.find((c) => c.id === 11).steps[0] = 'take:chimney';
  assert.match(check(d).join(), /bad steps/);
});

test('a knock refused at the door expects no request and no use', () => {
  const d = doc();
  d.cases.find((c) => c.id === 13).expect.request = 'Confirmed';
  assert.match(check(d).join(), /refused at the door has no request/);
});

test('a workload case names its door state', () => {
  const d = doc();
  delete d.cases.find((c) => c.id === 11).expect.door;
  assert.match(check(d).join(), /expect.door/);
});
