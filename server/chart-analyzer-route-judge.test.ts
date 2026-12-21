import assert from 'node:assert/strict';
import test from 'node:test';
import { decideChartReaderEvidence } from './chart-analyzer-route-judge.js';

const latestLogEvidence = {
  instrument: 'XAUUSD',
  price: 3658.23,
  charts: [
    {
      timeframe: '1H',
      swingHighs: [3855, 3725, 3715],
      swingLows: [3615, 3650, 3620],
      recentCandleRanges: [10, 8, 12, 15, 9, 11, 14, 10, 12, 8, 10, 15, 12, 10, 9, 11, 13, 10, 12, 10.23],
    },
    {
      timeframe: '15M',
      swingHighs: [3716, 3704, 3662],
      swingLows: [3628, 3636, 3644],
      recentCandleRanges: [3, 4, 5, 3.5, 4.2, 3.8, 4.1, 3.2, 4.5, 3.9, 4, 3.5, 4.2, 3.1, 3.8, 4, 3.6, 3.2, 2.8, 2.63],
    },
  ],
};

test('route judge uses the latest logged XAUUSD evidence to build the expected sell limit', () => {
  const result = decideChartReaderEvidence(latestLogEvidence);
  assert.equal(result.trade, 'SELL');
  assert.equal(result.entryType, 'SELL LIMIT');
  assert.ok(Math.abs(Number(result.entry) - 3683) <= 0.5, `entry ${result.entry}`);
  assert.ok(Math.abs(Number(result.stopLoss) - 3705.85) <= 0.5, `stop ${result.stopLoss}`);
  assert.ok(Math.abs(Number(result.tp1) - 3644) <= 0.01, `tp1 ${result.tp1}`);
  assert.equal(result.limitPlanValidated, true);
});
