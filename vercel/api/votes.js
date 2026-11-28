'use strict';

const { validateBallot, upsertEntry } = require('../lib/ballot');

const REPO = 'jeff5242/taiwan-vote-party-game';
const FILE_PATH = 'votes.json';
const BRANCH = 'main';
const CONTENTS_URL = `https://api.github.com/repos/${REPO}/contents/${FILE_PATH}`;
const ALLOWED_ORIGIN = 'https://jeff5242.github.io';
const DEADLINE = new Date(process.env.VOTE_DEADLINE || '2026-11-28T16:00:00+08:00');
const MAX_ENTRIES = 300;
const MAX_WRITE_TRIES = 5;
const CONFLICT_STATUSES = new Set([409, 422]);

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function githubHeaders() {
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new HttpError(500, '伺服器還沒設定好，請通知主辦人');
  return {
    Authorization: `Bearer ${token.trim()}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'vote-game-recorder',
  };
}

async function readVotesFile() {
  const response = await fetch(`${CONTENTS_URL}?ref=${BRANCH}`, { headers: githubHeaders(), cache: 'no-store' });
  if (!response.ok) throw new Error(`GitHub read failed: ${response.status}`);
  const file = await response.json();
  const parsed = JSON.parse(Buffer.from(file.content, 'base64').toString('utf8'));
  const entries = Array.isArray(parsed.entries) ? parsed.entries : [];
  return { sha: file.sha, entries };
}

async function writeVotesFile(entries, sha, name, timeIso) {
  const body = `${JSON.stringify({ updatedAt: timeIso, entries }, null, 2)}\n`;
  const response = await fetch(CONTENTS_URL, {
    method: 'PUT',
    headers: { ...githubHeaders(), 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message: `chore: record ballot (${entries.length} total)`,
      content: Buffer.from(body, 'utf8').toString('base64'),
      sha,
      branch: BRANCH,
    }),
  });
  if (CONFLICT_STATUSES.has(response.status)) return false;
  if (!response.ok) throw new Error(`GitHub write failed for ${name}: ${response.status}`);
  return true;
}

/** Re-reads and retries when another ballot was committed in between, so no ballot is lost. */
async function saveBallot(ballot) {
  for (let attempt = 0; attempt < MAX_WRITE_TRIES; attempt += 1) {
    const { sha, entries } = await readVotesFile();
    const isNewName = !entries.some((entry) => entry && entry.name === ballot.name);
    if (isNewName && entries.length >= MAX_ENTRIES) throw new HttpError(403, '參賽人數已滿');
    const timeIso = new Date().toISOString();
    const nextEntries = upsertEntry(entries, ballot, timeIso);
    if (await writeVotesFile(nextEntries, sha, ballot.name, timeIso)) return nextEntries;
  }
  throw new HttpError(503, '現在太多人同時送出，請再按一次');
}

function send(res, status, body) {
  res.setHeader('Access-Control-Allow-Origin', ALLOWED_ORIGIN);
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Vary', 'Origin');
  res.setHeader('Cache-Control', 'no-store');
  res.status(status).json(body);
}

async function handle(req) {
  if (req.method === 'GET') {
    const { entries } = await readVotesFile();
    return { entries, isOpen: Date.now() < DEADLINE.getTime() };
  }
  if (req.method === 'POST') {
    if (Date.now() >= DEADLINE.getTime()) throw new HttpError(403, '投票已截止');
    const result = validateBallot(req.body);
    if (!result.ok) throw new HttpError(400, result.error);
    return { entries: await saveBallot(result.value), isOpen: true };
  }
  throw new HttpError(405, '不支援這個操作');
}

module.exports = async (req, res) => {
  if (req.method === 'OPTIONS') {
    send(res, 204, null);
    return;
  }
  try {
    send(res, 200, { success: true, data: await handle(req), error: null });
  } catch (error) {
    const isExpected = error instanceof HttpError;
    if (!isExpected) console.error(`${req.method} /api/votes failed:`, error);
    send(res, isExpected ? error.status : 500, {
      success: false,
      data: null,
      error: isExpected ? error.message : '伺服器發生錯誤，請稍後再試',
    });
  }
};
