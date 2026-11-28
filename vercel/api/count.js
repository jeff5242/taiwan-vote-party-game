'use strict';

const { fetchResults } = require('../lib/count');
const { HttpError, endpoint } = require('../lib/store');

// The CEC site updates once a minute; the CDN keeps one copy so viewers do not multiply requests to it.
const COUNT_CACHE = 'public, s-maxage=45, stale-while-revalidate=120';

async function handle(req) {
  if (req.method !== 'GET') throw new HttpError(405, '不支援這個操作');
  const { results, failed } = await fetchResults();
  if (failed.length > 0) console.error('count pages failed:', failed.join('; '));
  if (results.countiesLoaded === 0) throw new HttpError(502, '讀不到中選會的開票資料');
  return { data: { results, failedCount: failed.length }, cacheControl: COUNT_CACHE };
}

module.exports = endpoint('/api/count', handle);
