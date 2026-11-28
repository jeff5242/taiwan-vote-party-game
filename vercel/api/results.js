'use strict';

const crypto = require('node:crypto');
const { validateResults } = require('../lib/ballot');
const { HttpError, updateStore, endpoint } = require('../lib/store');

function assertHost(pin) {
  const expected = process.env.HOST_PIN;
  if (!expected) throw new HttpError(500, '伺服器還沒設定主辦人密碼');
  const given = crypto.createHash('sha256').update(String(pin || '')).digest();
  const wanted = crypto.createHash('sha256').update(expected.trim()).digest();
  if (!crypto.timingSafeEqual(given, wanted)) throw new HttpError(401, '主辦人密碼不對');
}

async function handle(req) {
  if (req.method !== 'POST') throw new HttpError(405, '不支援這個操作');
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  assertHost(body.pin);
  const result = validateResults(body.results);
  if (!result.ok) throw new HttpError(400, result.error);
  const results = { ...result.value, updatedAt: new Date().toISOString() };
  const data = await updateStore((current) => ({
    data: { ...current, results },
    message: 'chore: update count results',
  }));
  return { data };
}

module.exports = endpoint('/api/results', handle);
