import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRss, parseFinancials } from '../src/lib/intel.ts';

test('parseRss strips the source suffix and unsafe links', () => {
  const [n] = parseRss('<item><title>A &amp; B - Src</title><link>javascript:x</link><source url="u">Src</source></item>');
  assert.equal(n!.title, 'A & B'); assert.equal(n!.link, null);
});
test('parseFinancials groups by year', () => {
  const r = parseFinancials({ timeseries: { result: [{ meta: { type: ['annualTotalDebt'] }, annualTotalDebt: [null, { asOfDate: '2025-12-31', currencyCode: 'USD', reportedValue: { raw: 5 } }] }] } });
  assert.deepEqual(r, { currency: 'USD', years: [{ date: '2025-12-31', TotalDebt: 5 }] });
});
