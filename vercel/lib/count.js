'use strict';

const BASE_URL = 'https://vote.cec.gov.tw/2026-local/zh-TW/TC';
const FETCH_TIMEOUT_MS = 8000;
const USER_AGENT = 'Mozilla/5.0 (compatible; election-party-scoreboard)';
const OTHER = '其他';

// Codes come from the CEC site's own area index (tree-compiled.2026-local.min.json).
// `question` links a county to a game question; `options` are that question's named candidates.
const COUNTIES = Object.freeze([
  { code: '63000', name: '臺北市', question: 'q1', options: ['蔣萬安', '沈伯洋'], hasOther: true },
  { code: '65000', name: '新北市', question: 'q2', options: ['李四川', '蘇巧慧'], hasOther: true },
  { code: '68000', name: '桃園市', question: 'q3', options: ['張善政', '黃世杰'], hasOther: true },
  { code: '66000', name: '臺中市', question: 'q4', options: ['江啟臣', '何欣純'], hasOther: true },
  { code: '67000', name: '臺南市', question: 'q5', options: ['陳亭妃', '謝龍介'], hasOther: true },
  { code: '64000', name: '高雄市', question: 'q6', options: ['賴瑞隆', '柯志恩'], hasOther: true },
  { code: '10017', name: '基隆市', question: 'q7', options: ['謝國樑', '童子瑋'], hasOther: true },
  { code: '10018', name: '新竹市', question: 'q8', options: ['高虹安', '莊競程', '何志勇'], hasOther: false },
  { code: '10004', name: '新竹縣', question: 'q9', options: ['徐欣瑩', '鄭朝方', '朱定瑀'], hasOther: false },
  { code: '10007', name: '彰化縣', question: 'q10', options: ['魏平政', '陳素月', '邱建富', '陳重嘉'], hasOther: false },
  { code: '10020', name: '嘉義市', question: 'q11', options: ['張啓楷', '王美惠'], hasOther: true },
  { code: '10002', name: '宜蘭縣', question: 'q12', options: ['吳宗憲', '林國漳'], hasOther: true },
  { code: '10015', name: '花蓮縣', question: 'q13', options: ['游淑貞', '魏嘉賢', '張峻', '羅佩秦'], hasOther: false },
  { code: '10005', name: '苗栗縣' },
  { code: '10008', name: '南投縣' },
  { code: '10009', name: '雲林縣' },
  { code: '10010', name: '嘉義縣' },
  { code: '10013', name: '屏東縣' },
  { code: '10014', name: '臺東縣' },
  { code: '10016', name: '澎湖縣' },
  { code: '09020', name: '金門縣' },
  { code: '09007', name: '連江縣' },
]);

const PARTY_SEAT = Object.freeze({ 中國國民黨: 'blue', 民主進步黨: 'green' });

const cellText = (html) => html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
// The site may print 啓/啟 either way; compare names with one spelling.
const sameName = (a, b) => a.replace(/啓/g, '啟') === b.replace(/啓/g, '啟');

/**
 * Parses one CEC "候選人得票數" page.
 * @param {string} html
 * @returns {{ sent: number, total: number, updated: string|null, candidates: {name: string, votes: number, rate: number, party: string}[] }}
 */
function parseCountPage(html) {
  const rows = [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map((match) => match[1]);
  const headRow = rows.find((row) => /<th[\s>]/.test(row));
  if (!headRow) throw new Error('count page has no header row');
  const headers = [...headRow.matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)].map((match) => cellText(match[1]));
  const column = (label) => {
    const index = headers.findIndex((header) => header.startsWith(label));
    if (index < 0) throw new Error(`count page has no "${label}" column`);
    return index;
  };
  const nameAt = column('姓名');
  const votesAt = column('得票數');
  const rateAt = column('得票率');
  const partyAt = column('推薦之政黨');

  const candidates = rows
    .map((row) => [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((match) => cellText(match[1])))
    .filter((cells) => cells.length > Math.max(nameAt, votesAt, rateAt, partyAt))
    .map((cells) => ({
      name: cells[nameAt].replace(/[^\p{Script=Han}\p{L}·．]/gu, ''),
      votes: Number(cells[votesAt].replace(/,/g, '')) || 0,
      rate: Number(cells[rateAt]) || 0,
      party: cells[partyAt],
    }));
  if (candidates.length === 0) throw new Error('count page has no candidates');

  const stations = html.match(/已送投票所數\/總投票所數:\s*([\d,]+)\s*\/\s*([\d,]+)/);
  const updated = cellText(html).match(/資料更新時間:\s*([\d/]+ [\d:]+)/);
  return {
    sent: stations ? Number(stations[1].replace(/,/g, '')) : 0,
    total: stations ? Number(stations[2].replace(/,/g, '')) : 0,
    updated: updated ? updated[1] : null,
    candidates,
  };
}

/** The candidate with the most votes, or null before any votes or on an exact tie. */
function findLeader(candidates) {
  const sorted = [...candidates].sort((a, b) => b.votes - a.votes);
  if (sorted.length === 0 || sorted[0].votes === 0) return null;
  if (sorted.length > 1 && sorted[1].votes === sorted[0].votes) return null;
  return sorted[0];
}

/** Maps a leader to the game option: a named option, "其他", or null when the question has neither. */
function toOption(county, leader) {
  const named = county.options.find((option) => sameName(option, leader.name));
  if (named) return named;
  return county.hasOther ? OTHER : null;
}

/**
 * Builds game results from the parsed pages. `pages` maps county code to a parsed page;
 * counties that failed to load are simply missing.
 */
function buildResults(pages, nowIso) {
  const picks = {};
  const progress = {};
  const seats = { blue: 0, green: 0, other: 0 };
  let leaders = 0;
  let finished = 0;

  for (const county of COUNTIES) {
    const page = pages[county.code];
    if (!page) continue;
    if (page.total > 0 && page.sent >= page.total) finished += 1;
    const leader = findLeader(page.candidates);
    if (leader) {
      leaders += 1;
      seats[PARTY_SEAT[leader.party] || 'other'] += 1;
    }
    if (!county.question) continue;
    progress[county.question] = {
      sent: page.sent,
      total: page.total,
      leader: leader ? leader.name : null,
      rate: leader ? leader.rate : null,
    };
    const option = leader ? toOption(county, leader) : null;
    if (option) picks[county.question] = option;
  }

  // Seat totals only mean something once every county has a leader.
  const hasAllLeaders = leaders === COUNTIES.length;
  return {
    picks,
    seats: hasAllLeaders ? seats : { blue: null, green: null, other: null },
    isFinal: finished === COUNTIES.length,
    updatedAt: nowIso,
    progress,
    countiesWithLeader: leaders,
    countiesLoaded: Object.keys(pages).length,
  };
}

async function fetchCountPage(code) {
  const response = await fetch(`${BASE_URL}/${code}000000000000.html`, {
    headers: { 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    cache: 'no-store',
  });
  if (!response.ok) throw new Error(`CEC ${code} responded ${response.status}`);
  return parseCountPage(await response.text());
}

/** Fetches all counties; a county that fails is skipped and reported in `failed`. */
async function fetchResults() {
  const settled = await Promise.allSettled(COUNTIES.map((county) => fetchCountPage(county.code)));
  const pages = {};
  const failed = [];
  settled.forEach((outcome, index) => {
    if (outcome.status === 'fulfilled') pages[COUNTIES[index].code] = outcome.value;
    else failed.push(`${COUNTIES[index].name}: ${outcome.reason && outcome.reason.message}`);
  });
  return { results: buildResults(pages, new Date().toISOString()), failed };
}

module.exports = { COUNTIES, parseCountPage, findLeader, buildResults, fetchResults };
