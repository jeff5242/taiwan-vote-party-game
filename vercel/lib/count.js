'use strict';

const BASE_URL = 'https://vote.cec.gov.tw/2026-local/zh-TW/TC';
// The Liberty Times election page reads these files; each carries SET, TVBS and CEC vote counts per candidate.
const MEDIA_URL = 'https://vote2-dot-ltn-election.de.r.appspot.com/outer';
const MEDIA_LABEL = '自由時報彙整';
const TV_CHANNELS = Object.freeze(['SET', 'TVBS']);
const CHANNEL_LABELS = Object.freeze({ TV: '電視台平均', CEC: '中選會' });
const MEDIA_PARTIES = Object.freeze({ 1: '民主進步黨', 2: '中國國民黨' });
const FETCH_TIMEOUT_MS = 8000;
const USER_AGENT = 'Mozilla/5.0 (compatible; election-party-scoreboard)';
const OTHER = '其他';

// Codes come from the CEC site's own area index (tree-compiled.2026-local.min.json);
// `media` is the same county's id on the Liberty Times page.
// `question` links a county to a game question; `options` are that question's named candidates.
const COUNTIES = Object.freeze([
  { code: '63000', media: 2, name: '臺北市', question: 'q1', options: ['蔣萬安', '沈伯洋'], hasOther: true },
  { code: '65000', media: 3, name: '新北市', question: 'q2', options: ['李四川', '蘇巧慧'], hasOther: true },
  { code: '68000', media: 4, name: '桃園市', question: 'q3', options: ['張善政', '黃世杰'], hasOther: true },
  { code: '66000', media: 5, name: '臺中市', question: 'q4', options: ['江啟臣', '何欣純'], hasOther: true },
  { code: '67000', media: 6, name: '臺南市', question: 'q5', options: ['陳亭妃', '謝龍介'], hasOther: true },
  { code: '64000', media: 7, name: '高雄市', question: 'q6', options: ['賴瑞隆', '柯志恩'], hasOther: true },
  { code: '10017', media: 21, name: '基隆市', question: 'q7', options: ['謝國樑', '童子瑋'], hasOther: true },
  { code: '10018', media: 22, name: '新竹市', question: 'q8', options: ['高虹安', '莊競程', '何志勇'], hasOther: false },
  { code: '10004', media: 10, name: '新竹縣', question: 'q9', options: ['徐欣瑩', '鄭朝方', '朱定瑀'], hasOther: false },
  { code: '10007', media: 12, name: '彰化縣', question: 'q10', options: ['魏平政', '陳素月', '邱建富', '陳重嘉'], hasOther: false },
  { code: '10020', media: 23, name: '嘉義市', question: 'q11', options: ['張啓楷', '王美惠'], hasOther: true },
  { code: '10002', media: 17, name: '宜蘭縣', question: 'q12', options: ['吳宗憲', '林國漳'], hasOther: true },
  { code: '10015', media: 18, name: '花蓮縣', question: 'q13', options: ['游淑貞', '魏嘉賢', '張峻', '羅佩秦'], hasOther: false },
  { code: '10005', media: 11, name: '苗栗縣' },
  { code: '10008', media: 13, name: '南投縣' },
  { code: '10009', media: 14, name: '雲林縣' },
  { code: '10010', media: 15, name: '嘉義縣' },
  { code: '10013', media: 16, name: '屏東縣' },
  { code: '10014', media: 19, name: '臺東縣' },
  { code: '10016', media: 20, name: '澎湖縣' },
  { code: '09020', media: 24, name: '金門縣' },
  { code: '09007', media: 25, name: '連江縣' },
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
 * Reads one Liberty Times county file. A candidate's votes are the average of the TV channels
 * that report them (the page itself ranks candidates the same way); the CEC count, which
 * arrives much later, is used only while no TV channel has votes.
 * @param {unknown} payload parsed JSON of mayorVote_1_<id>.txt
 * @returns {{ channel: string|null, electedName: string|null, candidates: {name: string, votes: number, rate: number, party: string}[] }}
 */
function parseMediaCounty(payload) {
  const list = payload && payload.data && Array.isArray(payload.data.candidates) ? payload.data.candidates : null;
  if (!list || list.length === 0) throw new Error('media file has no candidates');
  const votesOf = (candidate, channel) => {
    const value = candidate.votes ? Number(candidate.votes[channel]) : NaN;
    return Number.isFinite(value) && value > 0 ? value : 0;
  };
  const tvAverage = (candidate) => {
    const reported = TV_CHANNELS.map((channel) => votesOf(candidate, channel)).filter((votes) => votes > 0);
    return reported.length > 0 ? reported.reduce((sum, votes) => sum + votes, 0) / reported.length : 0;
  };
  const hasTvVotes = list.some((candidate) => tvAverage(candidate) > 0);
  const hasCecVotes = list.some((candidate) => votesOf(candidate, 'CEC') > 0);
  const channel = hasTvVotes ? 'TV' : (hasCecVotes ? 'CEC' : null);
  const counted = list.map((candidate) => (channel === 'TV' ? tvAverage(candidate) : votesOf(candidate, 'CEC')));
  const total = counted.reduce((sum, votes) => sum + votes, 0);
  const elected = list.find((candidate) => Number(candidate.Elected) === 1);
  return {
    channel,
    electedName: elected ? String(elected.Name) : null,
    candidates: list.map((candidate, index) => ({
      name: String(candidate.Name),
      votes: Math.round(counted[index]),
      rate: total > 0 ? Math.round((counted[index] / total) * 10000) / 100 : 0,
      party: MEDIA_PARTIES[candidate.PNo] || '其他',
    })),
  };
}

/** One county's standing: media counts when they have votes, the CEC page otherwise. */
function countyStanding(page, media) {
  const hasMediaVotes = Boolean(media) && Boolean(media.channel);
  const candidates = hasMediaVotes ? media.candidates : (page ? page.candidates : []);
  const electedName = media ? media.electedName : null;
  const leader = electedName
    ? candidates.find((candidate) => sameName(candidate.name, electedName)) || null
    : findLeader(candidates);
  const isCountComplete = Boolean(page) && page.total > 0 && page.sent >= page.total;
  return {
    leader,
    // Settled means it can no longer change: declared elected, or every polling station counted.
    isSettled: Boolean(leader) && (Boolean(electedName) || isCountComplete),
    channel: hasMediaVotes ? CHANNEL_LABELS[media.channel] : (leader ? CHANNEL_LABELS.CEC : null),
  };
}

/**
 * Builds game results. `pages` maps county code to a parsed CEC page and `mediaCounties`
 * maps county code to a parsed media file; a county that failed to load is simply missing.
 */
function buildResults(pages, nowIso, mediaCounties = {}, isMediaFinal = false) {
  const picks = {};
  const progress = {};
  const seats = { blue: 0, green: 0, other: 0 };
  let leaders = 0;
  let settledCount = 0;

  for (const county of COUNTIES) {
    const page = pages[county.code];
    const media = mediaCounties[county.code];
    if (!page && !media) continue;
    const standing = countyStanding(page, media);
    if (standing.isSettled) settledCount += 1;
    if (standing.leader) {
      leaders += 1;
      seats[PARTY_SEAT[standing.leader.party] || 'other'] += 1;
    }
    if (!county.question) continue;
    progress[county.question] = {
      sent: page ? page.sent : 0,
      total: page ? page.total : 0,
      leader: standing.leader ? standing.leader.name : null,
      rate: standing.leader ? standing.leader.rate : null,
      channel: standing.channel,
      settled: standing.isSettled,
    };
    const option = standing.leader ? toOption(county, standing.leader) : null;
    if (option) picks[county.question] = option;
  }

  // Seat totals only mean something once every county has a leader.
  const hasAllLeaders = leaders === COUNTIES.length;
  return {
    picks,
    seats: hasAllLeaders ? seats : { blue: null, green: null, other: null },
    isFinal: hasAllLeaders && (isMediaFinal || settledCount === COUNTIES.length),
    updatedAt: nowIso,
    progress,
    countiesWithLeader: leaders,
    countiesSettled: settledCount,
    countiesLoaded: COUNTIES.filter((county) => pages[county.code] || mediaCounties[county.code]).length,
    sourceLabel: Object.keys(mediaCounties).length > 0 ? MEDIA_LABEL : CHANNEL_LABELS.CEC,
  };
}

async function fetchJson(url) {
  const response = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    cache: 'no-store',
  });
  if (!response.ok) throw new Error(`${url} responded ${response.status}`);
  return response.json();
}

const fetchMediaCounty = async (mediaId) => parseMediaCounty(await fetchJson(`${MEDIA_URL}/mayorVote_1_${mediaId}.txt`));

/** True once the media site declares the whole count final; false when unknown. */
async function fetchMediaFinal() {
  try {
    const payload = await fetchJson(`${MEDIA_URL}/isFinal.txt`);
    return Number(payload && payload.data && payload.data.isFinal) === 1;
  } catch (error) {
    return false;
  }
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

/** Fetches both sources for all counties; whatever fails is skipped and reported in `failed`. */
async function fetchResults() {
  const [pageOutcomes, mediaOutcomes, isMediaFinal] = await Promise.all([
    Promise.allSettled(COUNTIES.map((county) => fetchCountPage(county.code))),
    Promise.allSettled(COUNTIES.map((county) => fetchMediaCounty(county.media))),
    fetchMediaFinal(),
  ]);
  const pages = {};
  const mediaCounties = {};
  const failed = [];
  COUNTIES.forEach((county, index) => {
    const page = pageOutcomes[index];
    const media = mediaOutcomes[index];
    if (page.status === 'fulfilled') pages[county.code] = page.value;
    else failed.push(`${county.name} CEC: ${page.reason && page.reason.message}`);
    if (media.status === 'fulfilled') mediaCounties[county.code] = media.value;
    else failed.push(`${county.name} media: ${media.reason && media.reason.message}`);
  });
  return { results: buildResults(pages, new Date().toISOString(), mediaCounties, isMediaFinal), failed };
}

module.exports = { COUNTIES, parseCountPage, parseMediaCounty, findLeader, buildResults, fetchResults };
