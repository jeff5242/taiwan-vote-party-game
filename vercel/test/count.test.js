'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { COUNTIES, parseCountPage, findLeader, buildResults } = require('../lib/count');

const fixture = fs.readFileSync(path.join(__dirname, 'fixtures', 'taipei-before-count.html'), 'utf8');

const page = (rows, sent = 10, total = 100) => ({
  sent, total, updated: '11/28 17:00',
  candidates: rows.map(([name, votes, party]) => ({ name, votes, rate: 0, party })),
});

test('parses the real CEC page: stations, update time and candidates', () => {
  const parsed = parseCountPage(fixture);
  assert.equal(parsed.sent, 0);
  assert.equal(parsed.total, 1790);
  assert.equal(parsed.updated, '11/28 16:08');
  assert.equal(parsed.candidates.length, 6);
  assert.deepEqual(parsed.candidates[4], { name: '蔣萬安', votes: 0, rate: 0, party: '中國國民黨' });
});

test('parses vote counts with thousands separators', () => {
  const counted = fixture.replace(/<td class="numeric">\s*0\s*<\/td>/, '<td class="numeric">\n 1,234,567 \n</td>');
  assert.equal(parseCountPage(counted).candidates[0].votes, 1234567);
});

test('rejects a page without the expected table', () => {
  assert.throws(() => parseCountPage('<html>maintenance</html>'));
});

test('no leader before any votes or on an exact tie', () => {
  assert.equal(findLeader(page([['甲', 0, 'x'], ['乙', 0, 'y']]).candidates), null);
  assert.equal(findLeader(page([['甲', 5, 'x'], ['乙', 5, 'y']]).candidates), null);
  assert.equal(findLeader(page([['甲', 5, 'x'], ['乙', 9, 'y']]).candidates).name, '乙');
});

test('maps leaders to options, 其他, and the 啓/啟 spelling', () => {
  const pages = {
    63000: page([['蔣萬安', 9, '中國國民黨'], ['沈伯洋', 5, '民主進步黨']]),
    65000: page([['蘇輝湟', 9, '無黨籍及未經政黨推薦'], ['李四川', 5, '中國國民黨']]),
    10020: page([['張啟楷', 9, '台灣民眾黨'], ['王美惠', 5, '民主進步黨']]),
    10018: page([['路人甲', 9, '無黨籍及未經政黨推薦'], ['高虹安', 5, '無黨籍及未經政黨推薦']]),
    10004: page([['鄭朝方', 0, '民主進步黨'], ['徐欣瑩', 0, '中國國民黨']]),
  };
  const results = buildResults(pages, 'now');
  assert.equal(results.picks.q1, '蔣萬安');
  assert.equal(results.picks.q2, '其他');
  assert.equal(results.picks.q11, '張啓楷');
  assert.equal('q8' in results.picks, false);
  assert.equal('q9' in results.picks, false);
  assert.deepEqual(results.seats, { blue: null, green: null, other: null });
  assert.equal(results.isFinal, false);
  assert.equal(results.progress.q1.leader, '蔣萬安');
});

test('seats and final flag appear once all 22 counties report', () => {
  const pages = {};
  COUNTIES.forEach((county, index) => {
    const party = index < 14 ? '中國國民黨' : (index < 20 ? '民主進步黨' : '無黨籍及未經政黨推薦');
    pages[county.code] = page([['甲', 9, party], ['乙', 5, 'x']], 100, 100);
  });
  const results = buildResults(pages, 'now');
  assert.deepEqual(results.seats, { blue: 14, green: 6, other: 2 });
  assert.equal(results.isFinal, true);
});
