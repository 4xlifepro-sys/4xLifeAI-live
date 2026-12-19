import assert from 'node:assert/strict';
import test from 'node:test';
import { applyChartAnalyzerStrategy } from './chart-analyzer-strategy.js';

const normalRanges = Array.from({ length: 20 }, () => 0.0003);

function setup(direction: 'BUY' | 'SELL' = 'BUY') {
  const charts = direction === 'BUY'
    ? [
        {
          timeframe: '1H',
          trend: 'Bullish',
          marketStructure: 'HH + HL',
          swingHighs: [1.0760, 1.0780, 1.0810],
          swingLows: [1.0726, 1.0708],
          recentCandleRanges: [...normalRanges],
        },
        {
          timeframe: '15M',
          trend: 'Bullish',
          marketStructure: 'HH + HL',
          swingHighs: [1.0752, 1.0775, 1.0800],
          swingLows: [1.0728, 1.0719],
          recentCandleRanges: [...normalRanges],
        },
      ]
    : [
        {
          timeframe: '1H',
          trend: 'Bearish',
          marketStructure: 'LL + LH',
          swingHighs: [1.0746, 1.0760, 1.0780],
          swingLows: [1.0710, 1.0690],
          recentCandleRanges: [...normalRanges],
        },
        {
          timeframe: '15M',
          trend: 'Bearish',
          marketStructure: 'LL + LH',
          swingHighs: [1.0745, 1.0752, 1.0770],
          swingLows: [1.0721, 1.0700, 1.0680],
          recentCandleRanges: [...normalRanges],
        },
      ];

  return {
    instrument: 'EURUSD',
    trade: direction,
    trend: direction === 'BUY' ? 'Bullish' : 'Bearish',
    timeframe: '1H/15M',
    screenshotMarketPrice: '1.0737',
    entry: '1.0737',
    confidence: 75,
    reasoning: 'Visible swing structure supports the direction.',
    warnings: '',
    charts,
  };
}

function resultFor(input: ReturnType<typeof setup>) {
  return applyChartAnalyzerStrategy(input, ['1H', '15M']);
}

test('BUY passes with visible target room and real TP1 R:R above 1.5', () => {
  const result = resultFor(setup('BUY'));
  assert.equal(result.trade, 'BUY');
  assert.equal(result.tp1, '1.07520');
  assert.match(result.riskReward, /^1:1\./);
  assert.ok(Number(result.confidence) <= 80);
});

test('EURUSD 15M golden price 1.0737 uses screenshot level targets', () => {
  const result = resultFor(setup('BUY'));
  assert.equal(result.entry, '1.07370');
  assert.equal(result.screenshotMarketPrice, '1.07370');
  assert.equal(result.tp1, '1.07520');
  assert.notEqual(result.tp1, '1.07463');
  assert.equal(result.confidence, 65);
});

test('BUY waits when nearest resistance is only three pips away', () => {
  const input = setup('BUY');
  input.charts[0].swingHighs = [1.0740, 1.0780];
  input.charts[1].swingHighs = [1.0740, 1.0775];
  const result = resultFor(input);
  assert.equal(result.trade, 'WAIT');
  assert.match(result.warnings, /no room to the next level/i);
  assert.equal(result.confidence, 15);
});

test('SELL mirror passes with visible lower targets and real R:R', () => {
  const result = resultFor(setup('SELL'));
  assert.equal(result.trade, 'SELL');
  assert.equal(result.tp1, '1.07210');
  assert.match(result.riskReward, /^1:1\./);
});

test('waits when real TP1 R:R is below 1.5', () => {
  const input = setup('BUY');
  input.charts[0].swingHighs = [1.0740];
  input.charts[1].swingHighs = [1.0740];
  const result = resultFor(input);
  assert.equal(result.trade, 'WAIT');
  assert.match(result.warnings, /risk\/reward is below 1\.5R/i);
});

test('waits after an entry-timeframe spike in the last three candles', () => {
  const input = setup('BUY');
  input.charts[1].recentCandleRanges = [...normalRanges.slice(0, 17), 0.0003, 0.0003, 0.0011];
  const result = resultFor(input);
  assert.equal(result.trade, 'WAIT');
  assert.match(result.warnings, /high volatility, wait for structure/i);
});

test('waits when higher-timeframe bearish structure conflicts with BUY', () => {
  const input = setup('BUY');
  input.charts[0].trend = 'Bearish';
  input.charts[0].marketStructure = 'LL + LH';
  const result = resultFor(input);
  assert.equal(result.trade, 'WAIT');
  assert.match(result.warnings, /higher-timeframe structure does not support BUY/i);
  assert.equal(result.confidence, 15);
});

test('waits for a stop tighter than half an average candle range', () => {
  const input = setup('BUY');
  input.charts[0].swingLows = [1.07365, 1.0734];
  input.charts[1].swingLows = [1.07365, 1.0734];
  const result = resultFor(input);
  assert.equal(result.trade, 'WAIT');
  assert.match(result.warnings, /stop distance is outside 0\.5x–4x/i);
});

test('waits for a stop wider than four average candle ranges', () => {
  const input = setup('BUY');
  input.charts[0].swingLows = [1.0700, 1.0680];
  input.charts[1].swingLows = [1.0700, 1.0680];
  const result = resultFor(input);
  assert.equal(result.trade, 'WAIT');
  assert.match(result.warnings, /stop distance is outside 0\.5x–4x/i);
});

test('moves a round-number stop one tick beyond the visible swing buffer', () => {
  const input = setup('BUY');
  input.charts[0].swingLows = [1.07303, 1.0708];
  input.charts[1].swingLows = [1.07303, 1.0719];
  const result = resultFor(input);
  assert.equal(result.trade, 'BUY');
  assert.equal(result.stopLoss, '1.07299');
});

test('waits when the right-axis last price cannot be read', () => {
  const input = setup('BUY');
  input.screenshotMarketPrice = 'N/A';
  const result = resultFor(input);
  assert.equal(result.trade, 'WAIT');
  assert.match(result.warnings, /no readable right-axis last price/i);
  assert.equal(result.confidence, 15);
});

test('TP targets are selected from visible chart swing prices, not R multiples', () => {
  const result = resultFor(setup('BUY'));
  const visibleHighs = [1.076, 1.078, 1.081, 1.0752, 1.0775, 1.08].map((price) => price.toFixed(5));
  assert.ok(visibleHighs.includes(result.tp1));
  assert.ok(visibleHighs.includes(result.tp2));
  assert.ok(visibleHighs.includes(result.tp3));
  assert.notEqual(result.tp1, '1.07463');
  assert.notEqual(result.riskReward, '1:1');
  assert.notEqual(result.riskReward, '1:2');
  assert.notEqual(result.riskReward, '1:3');
});
