'use strict';

const REPO = 'jeff5242/taiwan-vote-party-game';
const FILE_PATH = 'votes.json';
const BRANCH = 'main';
const CONTENTS_URL = `https://api.github.com/repos/${REPO}/contents/${FILE_PATH}`;
const ALLOWED_ORIGIN = 'https://jeff5242.github.io';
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

/** Reads votes.json from the repo. Returns { sha, data: { entries, results } }. */
async function readStore() {
  const response = await fetch(`${CONTENTS_URL}?ref=${BRANCH}`, { headers: githubHeaders(), cache: 'no-store' });
  if (!response.ok) throw new Error(`GitHub read failed: ${response.status}`);
  const file = await response.json();
  const parsed = JSON.parse(Buffer.from(file.content, 'base64').toString('utf8'));
  return {
    sha: file.sha,
    data: {
      entries: Array.isArray(parsed.entries) ? parsed.entries : [],
      results: parsed.results && typeof parsed.results === 'object' ? parsed.results : null,
    },
  };
}

async function writeStore(data, sha, message) {
  const body = `${JSON.stringify({ updatedAt: new Date().toISOString(), ...data }, null, 2)}\n`;
  const response = await fetch(CONTENTS_URL, {
    method: 'PUT',
    headers: { ...githubHeaders(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ message, content: Buffer.from(body, 'utf8').toString('base64'), sha, branch: BRANCH }),
  });
  if (CONFLICT_STATUSES.has(response.status)) return false;
  if (!response.ok) throw new Error(`GitHub write failed: ${response.status}`);
  return true;
}

/**
 * Applies `change(data)` to the stored data and commits it. Re-reads and retries when
 * another write landed in between, so concurrent ballots are not lost.
 * `change` must return { data, message } without mutating its argument.
 */
async function updateStore(change) {
  for (let attempt = 0; attempt < MAX_WRITE_TRIES; attempt += 1) {
    const { sha, data } = await readStore();
    const next = change(data);
    if (await writeStore(next.data, sha, next.message)) return next.data;
  }
  throw new HttpError(503, '現在太多人同時送出，請再按一次');
}

function send(res, status, body, cacheControl = 'no-store') {
  res.setHeader('Access-Control-Allow-Origin', ALLOWED_ORIGIN);
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Vary', 'Origin');
  res.setHeader('Cache-Control', cacheControl);
  res.status(status).json(body);
}

/** Wraps a handler with CORS preflight and the response envelope. */
function endpoint(name, handle) {
  return async (req, res) => {
    if (req.method === 'OPTIONS') {
      send(res, 204, null);
      return;
    }
    try {
      const { data, cacheControl } = await handle(req);
      send(res, 200, { success: true, data, error: null }, cacheControl);
    } catch (error) {
      const isExpected = error instanceof HttpError;
      if (!isExpected) console.error(`${req.method} ${name} failed:`, error);
      send(res, isExpected ? error.status : 500, {
        success: false,
        data: null,
        error: isExpected ? error.message : '伺服器發生錯誤，請稍後再試',
      });
    }
  };
}

module.exports = { HttpError, readStore, updateStore, endpoint };
