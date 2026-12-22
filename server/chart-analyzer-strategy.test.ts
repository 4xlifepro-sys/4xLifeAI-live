import assert from 'node:assert/strict';
import test from 'node:test';
import { decideScreenshotStrategy } from './chart-analyzer-strategy.js';

const bullishEvidence = {
  instrument: 'EURUSD',
  price: '105',
  charts: [
    { timeframe: '1H', swingHighs: [100, 105], swingLows: [95, 100], recentCandleRanges: [1, 1, 1] },
    { timeframe: '15M', swingHighs: [99, 102, 107, 110, 112], swingLows: [95, 100, 103, 104], recentCandleRanges: [1, 2, 1] },
  ],
};

test('bullish pullback returns a structure-based BUY LIMIT with visible targets', () => {
  const result = decideScreenshotStrategy(bullishEvidence);
  assert.equal(result.trade, 'BUY');
  assert.equal(result.status, 'PLANNED');
  assert.equal(result.entryType, 'BUY LIMIT');
  assert.equal(result.entry, '104.00000');
  assert.equal(result.stopLoss, '102.00000');
  assert.equal(result.tp1, '107.00000');
  assert.equal(result.tp2, '110.00000');
  assert.equal(result.tp3, '112.00000');
  assert.equal(result.riskReward, '1:1.50');
  assert.equal(result.tp2RiskReward, '1:3.00');
  assert.equal(result.tp3RiskReward, '1:4.00');
  assert.equal(result.warnings, 'Stop was widened to the minimum safe distance.');
  assert.equal(result.support, '104.00000');
  assert.equal(result.resistance, '107.00000');
  assert.ok(result.confidence <= 80);
});

test('bearish bounce returns a structure-based SELL LIMIT with correct level ordering', () => {
  const result = decideScreenshotStrategy({
    instrument: 'XAUUSD',
    price: 105,
    charts: [
      { timeframe: 'H1', swingHighs: [110, 105], swingLows: [108, 103], recentCandleRanges: [1, 1, 1] },
      { timeframe: 'M15', swingHighs: [110, 106, 102, 99], swingLows: [108, 103, 100, 95], recentCandleRanges: [1, 2, 1] },
    ],
  });
  assert.equal(result.trade, 'SELL');
  assert.equal(result.status, 'PLANNED');
  assert.equal(result.entryType, 'SELL LIMIT');
  assert.equal(result.entry, '106.000');
  assert.equal(result.stopLoss, '108.000');
  assert.equal(result.tp1, '103.000');
  assert.equal(result.riskReward, '1:1.50');
  assert.equal(result.warnings, 'Stop was widened to the minimum safe distance.');
  assert.equal(result.support, '103.000');
  assert.equal(result.resistance, '106.000');
});

test('the gold stop widens from a 3.25-point structure stop to a 7.50-point floor', () => {
  const result = decideScreenshotStrategy({
    instrument: 'XAUUSD',
    price: 4022.435,
    charts: [{ timeframe: '15M', swingHighs: [4018, 4030], swingLows: [4005, 4016], recentCandleRanges: [2, 3.25, 9.75] }],
  });
  assert.equal(result.entry, '4016.000');
  assert.equal(result.stopLoss, '4008.500');
  assert.equal(result.tp1, '4030.000');
  assert.equal(result.riskReward, '1:1.87');
});

test('the wider stop rechecks the original nearest target instead of promoting TP2', () => {
  const result = decideScreenshotStrategy({
    ...bullishEvidence,
    charts: [bullishEvidence.charts[0], { ...bullishEvidence.charts[1], swingHighs: [99, 102, 106, 110] }],
  });
  assert.equal(result.trade, 'BUY');
  assert.equal(result.status, 'DIRECTIONAL_ONLY');
  assert.equal(result.waitRule, 'TARGET_RR_BELOW_1_5');
  assert.equal(result.riskReward, 'N/A');
  assert.match(result.warnings, /Stop was widened to the minimum safe distance\./);
});

test('a structure stop already beyond the floor is retained without warning', () => {
  const result = decideScreenshotStrategy({
    ...bullishEvidence,
    price: '104.20',
    charts: [{ ...bullishEvidence.charts[0], swingHighs: [100, 107] }, { ...bullishEvidence.charts[1], recentCandleRanges: [0.2, 1, 1] }],
  });
  assert.equal(result.entry, '104.20000');
  assert.equal(result.stopLoss, '103.00000');
  assert.equal(result.riskReward, '1:2.33');
  assert.equal(result.warnings, '');
});

test('the forex stop rounds outward and a missing TP3 has no ratio', () => {
  const result = decideScreenshotStrategy({
    instrument: 'EURUSD',
    price: '1.07360',
    charts: [{ timeframe: '15M', swingHighs: [1.0747, 1.0744, 1.0737], swingLows: [1.0738, 1.0733, 1.0731], recentCandleRanges: [0.00011] }],
  });
  assert.equal(result.entry, '1.07370');
  assert.equal(result.stopLoss, '1.07387');
  assert.equal(result.tp1, '1.07330');
  assert.equal(result.riskReward, '1:2.35');
  assert.equal(result.tp2RiskReward, '1:3.53');
  assert.equal(result.tp3, 'N/A');
  assert.equal(result.tp3RiskReward, undefined);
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
