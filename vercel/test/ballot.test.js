'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { validateBallot, validateResults, upsertEntry } = require('../lib/ballot');

const picks = () => ({
  q1: '蔣萬安', q2: '李四川', q3: '張善政', q4: '江啟臣', q5: '陳亭妃', q6: '賴瑞隆', q7: '謝國樑',
  q8: '高虹安', q9: '鄭朝方', q10: '魏平政', q11: '王美惠', q12: '吳宗憲', q13: '羅佩秦',
});
const ballot = (overrides = {}) => ({
  name: '小明', picks: picks(), seats: { blue: 12, green: 8, other: 2 }, ...overrides,
});

test('accepts a complete ballot and trims the name', () => {
  const result = validateBallot(ballot({ name: '  小明 ' }));
  assert.equal(result.ok, true);
  assert.equal(result.value.name, '小明');
});

test('rejects seat totals that are not 22', () => {
  const result = validateBallot(ballot({ seats: { blue: 11, green: 6, other: 1 } }));
  assert.equal(result.ok, false);
  assert.match(result.error, /18/);
});

test('rejects an empty name, a long name and a missing answer', () => {
  assert.equal(validateBallot(ballot({ name: ' ' })).ok, false);
  assert.equal(validateBallot(ballot({ name: '字'.repeat(21) })).ok, false);
  const missing = picks();
  delete missing.q13;
  assert.equal(validateBallot(ballot({ picks: missing })).ok, false);
});

test('rejects options that are not on the ballot and non-integer seats', () => {
  assert.equal(validateBallot(ballot({ picks: { ...picks(), q8: '其他' } })).ok, false);
  assert.equal(validateBallot(ballot({ seats: { blue: '12', green: 8, other: 2 } })).ok, false);
  assert.equal(validateBallot(null).ok, false);
});

test('drops extra fields from the stored ballot', () => {
  const result = validateBallot({ ...ballot(), admin: true, picks: { ...picks(), q99: 'x' } });
  assert.deepEqual(Object.keys(result.value), ['name', 'picks', 'seats']);
  assert.equal('q99' in result.value.picks, false);
});

test('upsert replaces the same name, keeps others and does not mutate the input', () => {
  const before = [{ name: '小明', time: 'old', picks: {}, seats: {} }, { name: '小華', time: 't', picks: {}, seats: {} }];
  const after = upsertEntry(before, validateBallot(ballot()).value, 'new');
  assert.equal(before.length, 2);
  assert.equal(before[0].time, 'old');
  assert.deepEqual(after.map((entry) => entry.name), ['小華', '小明']);
  assert.equal(after[1].time, 'new');
});

test('results accept partial picks and unknown seats', () => {
  const result = validateResults({ picks: { q1: '蔣萬安', q2: '' }, seats: { blue: 14 }, isFinal: false });
  assert.equal(result.ok, true);
  assert.deepEqual(result.value.picks, { q1: '蔣萬安' });
  assert.deepEqual(result.value.seats, { blue: 14, green: null, other: null });
  assert.equal(result.value.isFinal, false);
});

test('results reject a name that is not an option and a bad seat count', () => {
  assert.equal(validateResults({ picks: { q1: '路人甲' } }).ok, false);
  assert.equal(validateResults({ seats: { blue: 23 } }).ok, false);
  assert.equal(validateResults('x').ok, false);
});
