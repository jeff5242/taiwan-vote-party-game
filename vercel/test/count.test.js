'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { COUNTIES, parseCountPage, parseMediaCounty, findLeader, buildResults } = require('../lib/count');
const readJson = (name) => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8'));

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

test('media file: averages the TV channels and computes vote share', () => {
  const county = parseMediaCounty(readJson('ltn-hsinchu-county.json'));
  assert.equal(county.channel, 'TV');
  assert.equal(county.electedName, null);
  assert.deepEqual(county.candidates[0], { name: '鄭朝方', votes: 13544, rate: 58.16, party: '民主進步黨' });
  assert.equal(county.candidates[1].party, '中國國民黨');
  assert.equal(county.candidates[2].party, '其他');
});

test('media file: a nearly empty CEC count does not distort the leader', () => {
  const county = parseMediaCounty(readJson('ltn-tainan.json'));
  assert.equal(county.channel, 'TV');
  assert.equal(findLeader(county.candidates).name, '陳亭妃');
});

test('media file: rejects a payload without candidates', () => {
  assert.throws(() => parseMediaCounty({ data: {} }));
});

test('media leaders are live until declared elected or fully counted', () => {
  const live = parseMediaCounty(readJson('ltn-hsinchu-county.json'));
  const pages = { 10004: page([['鄭朝方', 0, '民主進步黨']], 0, 492) };
  const results = buildResults(pages, 'now', { 10004: live });
  assert.equal(results.picks.q9, '鄭朝方');
  assert.equal(results.progress.q9.settled, false);
  assert.equal(results.progress.q9.channel, '電視台平均');
  assert.equal(results.sourceLabel, '自由時報彙整');

  const payload = readJson('ltn-hsinchu-county.json');
  payload.data.candidates[1].Elected = 1;
  const declared = buildResults(pages, 'now', { 10004: parseMediaCounty(payload) });
  assert.equal(declared.picks.q9, '徐欣瑩');
  assert.equal(declared.progress.q9.settled, true);
  assert.equal(declared.isFinal, false);
});

test('falls back to the CEC page when the media file has no votes', () => {
  const payload = readJson('ltn-hsinchu-county.json');
  payload.data.candidates.forEach((candidate) => { candidate.votes = { CEC: 0, TVBS: null, SET: null }; });
  const pages = { 10004: page([['徐欣瑩', 9, '中國國民黨'], ['鄭朝方', 5, '民主進步黨']], 492, 492) };
  const results = buildResults(pages, 'now', { 10004: parseMediaCounty(payload) });
  assert.equal(results.picks.q9, '徐欣瑩');
  assert.equal(results.progress.q9.settled, true);
  assert.equal(results.progress.q9.channel, '中選會');
});
