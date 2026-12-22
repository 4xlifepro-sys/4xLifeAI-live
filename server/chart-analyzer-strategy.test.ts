import assert from 'node:assert/strict';
import test from 'node:test';
import { decideScreenshotStrategy } from './chart-analyzer-strategy.js';

const bullishEvidence = {
  instrument: 'EURUSD',
  price: '105',
  charts: [
    { timeframe: '1H', swingHighs: [100, 105], swingLows: [95, 100], recentCandleRanges: [1, 1, 1] },
    { timeframe: '15M', swingHighs: [99, 102, 106, 110], swingLows: [95, 100, 103, 104], recentCandleRanges: [1, 2, 1] },
  ],
};

test('bullish pullback returns a structure-based BUY LIMIT with visible targets', () => {
  const result = decideScreenshotStrategy(bullishEvidence);
  assert.equal(result.trade, 'BUY');
  assert.equal(result.status, 'PLANNED');
  assert.equal(result.entryType, 'BUY LIMIT');
  assert.equal(result.entry, '104.00000');
  assert.equal(result.stopLoss, '103.00000');
  assert.equal(result.tp1, '106.00000');
  assert.equal(result.tp2, '110.00000');
  assert.equal(result.tp3, 'N/A');
  assert.equal(result.riskReward, '1:2.00');
  assert.equal(result.support, '104.00000');
  assert.equal(result.resistance, '106.00000');
  assert.ok(result.confidence <= 80);
});

test('bearish bounce returns a structure-based SELL LIMIT with correct level ordering', () => {
  const result = decideScreenshotStrategy({
    instrument: 'XAUUSD',
    price: 105,
    charts: [
      { timeframe: 'H1', swingHighs: [110, 105], swingLows: [108, 103], recentCandleRanges: [1, 1, 1] },
      { timeframe: 'M15', swingHighs: [110, 106, 102, 99], swingLows: [108, 104, 100, 95], recentCandleRanges: [1, 2, 1] },
    ],
  });
  assert.equal(result.trade, 'SELL');
  assert.equal(result.status, 'PLANNED');
  assert.equal(result.entryType, 'SELL LIMIT');
  assert.equal(result.entry, '106.000');
  assert.equal(result.stopLoss, '107.000');
  assert.equal(result.tp1, '104.000');
  assert.equal(result.riskReward, '1:2.00');
  assert.equal(result.support, '104.000');
  assert.equal(result.resistance, '106.000');
});

test('higher-timeframe bias remains primary during a lower-timeframe pullback', () => {
  const result = decideScreenshotStrategy({
    instrument: 'EURUSD',
    price: 105,
    charts: [
      { timeframe: '1H', swingHighs: [100, 105], swingLows: [95, 100], recentCandleRanges: [1, 1] },
      { timeframe: '15M', swingHighs: [110, 108, 106], swingLows: [106, 104, 102], recentCandleRanges: [0.5, 0.5] },
    ],
  });
  assert.equal(result.trade, 'BUY');
  assert.equal(result.tfStatus, 'CONFLICT');
  assert.match(result.warnings, /higher- and lower-timeframe structures conflict/i);
});

test('readable structure with unreadable price returns direction but no invented execution prices', () => {
  const result = decideScreenshotStrategy({ ...bullishEvidence, price: '' });
  assert.equal(result.trade, 'BUY');
  assert.equal(result.entry, 'N/A');
  assert.equal(result.stopLoss, 'N/A');
  assert.equal(result.tp1, 'N/A');
  assert.ok(result.confidence <= 12);
  assert.equal(result.waitRule, 'PRICE_UNREADABLE');
  assert.match(result.warnings, /screenshot price is unreadable/i);
});

test('flat or insufficient swing evidence returns WAIT with no fabricated levels', () => {
  const result = decideScreenshotStrategy({
    instrument: 'EURUSD',
    price: '1.0737',
    charts: [{ timeframe: '15', swingHighs: [1.075, 1.075], swingLows: [1.072, 1.072], recentCandleRanges: [0.001] }],
  });
  assert.equal(result.trade, 'WAIT');
  assert.equal(result.status, 'WAITING');
  assert.equal(result.support, '1.07200');
  assert.equal(result.resistance, '1.07500');
});

test('a distant pullback level leaves a directional bias without fabricating an entry', () => {
  const result = decideScreenshotStrategy({
    instrument: 'XAUUSD',
    price: 4200,
    charts: [{ timeframe: '4H', swingHighs: [4100, 4150], swingLows: [4000, 4050], recentCandleRanges: [10, 10] }],
  });
  assert.equal(result.trade, 'BUY');
  assert.equal(result.status, 'DIRECTIONAL_ONLY');
  assert.equal(result.entry, 'N/A');
  assert.match(result.warnings, /pullback level is too far/i);
});
