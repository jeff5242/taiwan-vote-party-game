'use strict';

const OTHER = '其他';
const TOTAL_SEATS = 22;
const MAX_NAME_LENGTH = 20;

const question = (id, options) => Object.freeze({ id, options: Object.freeze(options) });

// Keep in sync with CONFIG.questions in index.html.
const QUESTIONS = Object.freeze([
  question('q1', ['蔣萬安', '沈伯洋', OTHER]),
  question('q2', ['李四川', '蘇巧慧', OTHER]),
  question('q3', ['張善政', '黃世杰', OTHER]),
  question('q4', ['江啟臣', '何欣純', OTHER]),
  question('q5', ['陳亭妃', '謝龍介', OTHER]),
  question('q6', ['賴瑞隆', '柯志恩', OTHER]),
  question('q7', ['謝國樑', '童子瑋', OTHER]),
  question('q8', ['高虹安', '莊競程', '何志勇']),
  question('q9', ['徐欣瑩', '鄭朝方', '朱定瑀']),
  question('q10', ['魏平政', '陳素月', '邱建富', '陳重嘉']),
  question('q11', ['張啓楷', '王美惠', OTHER]),
  question('q12', ['吳宗憲', '林國漳', OTHER]),
  question('q13', ['游淑貞', '魏嘉賢', '張峻', '羅佩秦']),
]);

const SEAT_FIELDS = Object.freeze(['blue', 'green', 'other']);

const fail = (error) => ({ ok: false, error });
const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * Validates a ballot sent by the page.
 * @param {unknown} input
 * @returns {{ ok: true, value: { name: string, picks: object, seats: object } } | { ok: false, error: string }}
 */
function validateBallot(input) {
  if (!isPlainObject(input)) return fail('資料格式錯誤');

  if (typeof input.name !== 'string') return fail('請填寫參賽者名稱');
  const name = input.name.replace(/\s+/g, ' ').trim();
  if (name.length === 0) return fail('請填寫參賽者名稱');
  if ([...name].length > MAX_NAME_LENGTH) return fail(`名稱最多 ${MAX_NAME_LENGTH} 個字`);

  if (!isPlainObject(input.picks)) return fail('缺少預測內容');
  const picks = {};
  for (const q of QUESTIONS) {
    const pick = input.picks[q.id];
    if (typeof pick !== 'string' || !q.options.includes(pick)) return fail('有題目還沒選');
    picks[q.id] = pick;
  }

  if (!isPlainObject(input.seats)) return fail('缺少總席次預測');
  const seats = {};
  for (const field of SEAT_FIELDS) {
    const count = input.seats[field];
    if (!Number.isInteger(count) || count < 0 || count > TOTAL_SEATS) {
      return fail(`席次請填 0 到 ${TOTAL_SEATS} 的整數`);
    }
    seats[field] = count;
  }
  const seatSum = SEAT_FIELDS.reduce((total, field) => total + seats[field], 0);
  if (seatSum !== TOTAL_SEATS) return fail(`總席次合計 ${seatSum} 席，必須剛好 ${TOTAL_SEATS} 席`);

  return { ok: true, value: { name, picks, seats } };
}

/** Returns a new entries array where the ballot replaces any earlier one with the same name. */
function upsertEntry(entries, ballot, timeIso) {
  const others = entries.filter((entry) => entry && entry.name !== ballot.name);
  return [...others, { name: ballot.name, time: timeIso, picks: ballot.picks, seats: ballot.seats }];
}

/**
 * Validates count results sent by the host. A question without a leader yet is left out;
 * a seat count that is not known yet is null.
 * @param {unknown} input
 * @returns {{ ok: true, value: { picks: object, seats: object, isFinal: boolean } } | { ok: false, error: string }}
 */
function validateResults(input) {
  if (!isPlainObject(input)) return fail('資料格式錯誤');
  const rawPicks = isPlainObject(input.picks) ? input.picks : {};
  const picks = {};
  for (const q of QUESTIONS) {
    const pick = rawPicks[q.id];
    if (pick === undefined || pick === null || pick === '') continue;
    if (typeof pick !== 'string' || !q.options.includes(pick)) return fail('開票結果裡有不在選項內的人選');
    picks[q.id] = pick;
  }
  const rawSeats = isPlainObject(input.seats) ? input.seats : {};
  const seats = {};
  for (const field of SEAT_FIELDS) {
    const count = rawSeats[field];
    if (count === undefined || count === null || count === '') {
      seats[field] = null;
      continue;
    }
    if (!Number.isInteger(count) || count < 0 || count > TOTAL_SEATS) {
      return fail(`席次請填 0 到 ${TOTAL_SEATS} 的整數`);
    }
    seats[field] = count;
  }
  return { ok: true, value: { picks, seats, isFinal: input.isFinal === true } };
}

module.exports = { validateBallot, validateResults, upsertEntry, TOTAL_SEATS };
