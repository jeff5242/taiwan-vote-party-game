'use strict';

const { validateBallot, upsertEntry } = require('../lib/ballot');
const { HttpError, readStore, updateStore, endpoint } = require('../lib/store');

const DEADLINE = new Date(process.env.VOTE_DEADLINE || '2026-11-28T16:00:00+08:00');
const MAX_ENTRIES = 300;
// Every open page polls this endpoint; the CDN answers most polls so GitHub's API quota is not used up.
const READ_CACHE = 'public, s-maxage=8, stale-while-revalidate=20';

const isOpen = () => Date.now() < DEADLINE.getTime();

async function handle(req) {
  if (req.method === 'GET') {
    const { data } = await readStore();
    return { data: { ...data, isOpen: isOpen() }, cacheControl: READ_CACHE };
  }
  if (req.method === 'POST') {
    if (!isOpen()) throw new HttpError(403, '投票已截止');
    const result = validateBallot(req.body);
    if (!result.ok) throw new HttpError(400, result.error);
    const ballot = result.value;
    const data = await updateStore((current) => {
      const isNewName = !current.entries.some((entry) => entry && entry.name === ballot.name);
      if (isNewName && current.entries.length >= MAX_ENTRIES) throw new HttpError(403, '參賽人數已滿');
      const entries = upsertEntry(current.entries, ballot, new Date().toISOString());
      return { data: { ...current, entries }, message: `chore: record ballot (${entries.length} total)` };
    });
    return { data: { ...data, isOpen: true } };
  }
  throw new HttpError(405, '不支援這個操作');
}

module.exports = endpoint('/api/votes', handle);
