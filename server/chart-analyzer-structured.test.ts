import assert from 'node:assert/strict';
import test from 'node:test';
import { signalOrderType, signalPlanStatus } from '../src/lib/signalOrderType.js';
import { parseChartReaderResponse } from './chart-analyzer-reader.js';

const action = { pullback: 'DOWN', retestLevel: 100, rejection: 'BULLISH', stabilization: 'UNKNOWN', momentum: 'NONE', latestCandle: 'FORMING', uncertainty: '' };
const chart = { timeframe: 'H1', swingHighs: [105, 110], swingLows: [95, 100], recentCandleRanges: [1, 2], priceAction: action };

test('reader accepts structured evidence and rejects missing or invented enum values', () => {
  const input = { instrument: 'XAUUSD', price: 105, charts: [chart] };
  assert.equal(parseChartReaderResponse(JSON.stringify(input), 1)?.charts[0].priceAction.latestCandle, 'FORMING');
  assert.equal(parseChartReaderResponse(JSON.stringify({ ...input, charts: [{ ...chart, priceAction: undefined }] }), 1), null);
  assert.equal(parseChartReaderResponse(JSON.stringify({ ...input, charts: [{ ...chart, priceAction: { ...action, latestCandle: 'MAYBE' } }] }), 1), null);
  assert.equal(parseChartReaderResponse(JSON.stringify(input), 2), null);
});

test('all four order types survive storage metadata without guessing old records', () => {
  assert.equal(signalOrderType('BUY', 'BUY immediate entry; reason'), 'BUY');
  assert.equal(signalOrderType('SELL', 'SELL immediate entry; reason'), 'SELL');
  assert.equal(signalOrderType('BUY', 'BUY LIMIT planned, not active until price reaches entry; expiry 8 candles.'), 'BUY LIMIT');
  assert.equal(signalOrderType('SELL', 'SELL LIMIT planned, not active until price reaches entry; expiry 8 candles.'), 'SELL LIMIT');
  assert.equal(signalOrderType('BUY', '[ANALYZER_APPROVED] BUY LIMIT planned, not active until price reaches entry; expiry 8 15M candles.'), 'BUY LIMIT');
  assert.equal(signalPlanStatus('[ANALYZER_APPROVED] BUY LIMIT planned, not active until price reaches entry;'), 'APPROVED');
  assert.equal(signalPlanStatus('BUY LIMIT planned, not active until price reaches entry;'), null);
  assert.equal(signalOrderType('BUY', 'an old signal'), null);
  assert.equal(signalOrderType('SELL', 'BUY LIMIT planned, not active until price reaches entry; expiry 8 candles.'), null);
});
