import assert from 'node:assert/strict';
import test from 'node:test';
import { applyChartAnalyzerStrategy, normalizeChartTimeframe } from './chart-analyzer-strategy.js';

const normalRanges = Array.from({ length: 20 }, () => 0.0003);

function setup(direction: 'BUY' | 'SELL' | 'WAIT' = 'BUY') {
  const charts = direction === 'BUY'
    ? [
        {
          timeframe: '1H',
          visiblePriceRange: { low: 1.068, high: 1.081 },
          trend: 'Bullish',
          marketStructure: 'HH + HL',
          swingHighs: [1.0760, 1.0780, 1.0810],
          swingLows: [1.0708, 1.0726],
          recentCandleRanges: [...normalRanges],
        },
        {
          timeframe: '15M',
          visiblePriceRange: { low: 1.068, high: 1.081 },
          trend: 'Bullish',
          marketStructure: 'HH + HL',
          swingHighs: [1.0752, 1.0775, 1.0800],
          swingLows: [1.0719, 1.0728],
          recentCandleRanges: [...normalRanges],
        },
      ]
    : [
        {
          timeframe: '1H',
          visiblePriceRange: { low: 1.068, high: 1.081 },
          trend: 'Bearish',
          marketStructure: 'LL + LH',
          swingHighs: [1.0780, 1.0760, 1.0746],
          swingLows: [1.0710, 1.0690],
          recentCandleRanges: [...normalRanges],
        },
        {
          timeframe: '15M',
          visiblePriceRange: { low: 1.068, high: 1.081 },
          trend: 'Bearish',
          marketStructure: 'LL + LH',
          swingHighs: [1.0770, 1.0752, 1.0745],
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

test('uses BUY LIMIT when nearby resistance blocks the market entry but retest passes', () => {
  const input = setup('BUY');
  input.charts[0].swingHighs = [1.0740, 1.0780];
  input.charts[1].swingHighs = [1.0740, 1.0775];
  input.charts[1].swingLows = [1.0722, 1.0728];
  const result = resultFor(input);
  assert.equal(result.trade, 'BUY');
  assert.equal(result.status, 'PLANNED');
  assert.equal(result.entryType, 'BUY LIMIT');
  assert.equal(result.entry, '1.07280');
  assert.equal(result.tp1, '1.07400');
  assert.ok(Number(result.riskReward.split(':')[1]) >= 1.5);
  assert.equal(result.limitExpiryCandles, 8);
  assert.equal(result.limitPlanValidated, true);
});

test('SELL mirror passes with visible lower targets and real R:R', () => {
  const result = resultFor(setup('SELL'));
  assert.equal(result.trade, 'SELL');
  assert.equal(result.tp1, '1.07210');
  assert.match(result.riskReward, /^1:1\./);
});

test('BUY waits when the nearest visible target cannot satisfy 1.5R', () => {
  const input = setup('BUY');
  input.charts[0].swingHighs = [1.0740];
  input.charts[1].swingHighs = [1.0740];
  const result = resultFor(input);
  assert.equal(result.trade, 'WAIT');
  assert.match(result.warnings, /risk\/reward is below 1\.5R/i);
});

test('uses a low-confidence BUY LIMIT after a spike when the retest plan is valid', () => {
  const input = setup('BUY');
  input.charts[1].recentCandleRanges = [...normalRanges.slice(0, 17), 0.0003, 0.0003, 0.0011];
  const result = resultFor(input);
  assert.equal(result.trade, 'BUY');
  assert.equal(result.status, 'PLANNED');
  assert.equal(result.entryType, 'BUY LIMIT');
  assert.match(result.warnings, /high volatility, wait for structure/i);
  assert.ok(Number(result.confidence) < 55);
  assert.equal(result.limitExpiryCandles, 8);
});

test('waits when higher-timeframe bearish structure conflicts with BUY', () => {
  const input = setup('BUY');
  input.charts[0].trend = 'Bearish';
  input.charts[0].marketStructure = 'LL + LH';
  input.charts[0].swingHighs = [1.0780, 1.0760];
  input.charts[0].swingLows = [1.0710, 1.0690];
  const result = resultFor(input);
  assert.equal(result.trade, 'WAIT');
  assert.match(result.warnings, /higher-timeframe structure does not support BUY/i);
  assert.equal(result.confidence, 15);
});

test('waits for a stop tighter than half an average candle range', () => {
  const input = setup('BUY');
  input.charts[0].swingLows = [1.0734, 1.07365];
  input.charts[1].swingLows = [1.0734, 1.07365];
  const result = resultFor(input);
  assert.equal(result.trade, 'WAIT');
  assert.match(result.warnings, /stop distance is outside 0\.5x–4x/i);
});

test('waits for a stop wider than four average candle ranges', () => {
  const input = setup('BUY');
  input.charts[0].swingLows = [1.0680, 1.0700];
  input.charts[1].swingLows = [1.0680, 1.0700];
  const result = resultFor(input);
  assert.equal(result.trade, 'WAIT');
  assert.match(result.warnings, /stop distance is outside 0\.5x–4x/i);
});

test('moves a round-number stop one tick beyond the visible swing buffer', () => {
  const input = setup('BUY');
  input.charts[0].swingLows = [1.0708, 1.07303];
  input.charts[1].swingLows = [1.0719, 1.07303];
  const result = resultFor(input);
  assert.equal(result.trade, 'BUY');
  assert.equal(result.stopLoss, '1.07299');
});

test('waits when the right-axis last price cannot be read', () => {
  const input = setup('BUY');
  input.screenshotMarketPrice = 'N/A';
  const result = resultFor(input);
  assert.equal(result.trade, 'WAIT');
  assert.match(result.warnings, /right-axis last price could not be read/i);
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

test('normalizes common broker timeframe aliases without inferring intervals', () => {
  for (const [alias, canonical] of [
    ['H1', '1H'], ['1h', '1H'], ['M15', '15M'], ['15', '15M'], ['15m', '15M'],
    ['60', '1H'], ['H4', '4H'], ['4h', '4H'], ['D', '1D'], ['1D', '1D'],
  ]) {
    assert.equal(normalizeChartTimeframe(alias), canonical, alias);
  }
  assert.equal(normalizeChartTimeframe('unreadable'), null);
});

test('XAUUSD WAIT retains visible levels and names both timeframe structures', () => {
  const input = setup('BUY');
  input.instrument = 'XAUUSD';
  input.trade = 'WAIT';
  input.timeframe = 'H1/M15';
  input.screenshotMarketPrice = '4054.675';
  input.entry = '4054.675';
  input.charts[0].timeframe = 'H1';
  input.charts[0].visiblePriceRange = { low: 3960, high: 4180 };
  input.charts[0].trend = 'Bullish';
  input.charts[0].marketStructure = 'HH + HL';
  input.charts[0].swingHighs = [4061.1, 4059.8, 5000];
  input.charts[0].swingLows = [3968.1, 4030.0, 3000];
  input.charts[1].timeframe = 'M15';
  input.charts[1].visiblePriceRange = { low: 4025, high: 4075 };
  input.charts[1].trend = 'Bearish';
  input.charts[1].marketStructure = 'LL + LH';
  input.charts[1].swingHighs = [4059.8, 4062.0];
  input.charts[1].swingLows = [4028.5, 4029.9];

  const result = applyChartAnalyzerStrategy(input, ['H1', 'M15']);
  assert.equal(result.trade, 'WAIT');
  assert.equal(result.trend, 'Bearish');
  assert.equal(result.screenshotMarketPrice, '4054.675');
  assert.equal(result.timeframe, '1H/15M');
  assert.equal(result.tfStatus, 'CONFLICT');
  assert.ok(Number(result.support) >= 4028 && Number(result.support) <= 4030);
  assert.ok(Number(result.support) < Number(result.screenshotMarketPrice));
  assert.ok(Number(result.resistance) >= 4059 && Number(result.resistance) <= 4060);
  assert.ok(Number(result.resistance) > Number(result.screenshotMarketPrice));
  const userText = `${result.reasoning} ${result.warnings} ${result.timeframe} ${result.tfNote}`;
  assert.match(userText, /1H.*bearish.*15M.*rising/i);
  assert.doesNotMatch(userText, /null|Strategy gate|evidence is missing/i);
  assert.doesNotMatch(JSON.stringify(result), /null/i);
});

test('unknown timeframe clears the timeframe label but keeps visible wait levels', () => {
  const input = setup('BUY');
  input.trade = 'WAIT';
  const result = applyChartAnalyzerStrategy(input, ['H1', 'unreadable']);
  assert.equal(result.trade, 'WAIT');
  assert.equal(result.timeframe, '');
  assert.notEqual(result.support, 'N/A');
  assert.notEqual(result.resistance, 'N/A');
  assert.doesNotMatch(`${result.reasoning} ${result.warnings} ${result.timeframe}`, /null|Strategy gate|evidence is missing/i);
});

test('XAUUSD rally golden creates a visible-level BUY LIMIT plan', () => {
  const input = setup('BUY');
  input.instrument = 'XAUUSD';
  input.timeframe = '1H/15M';
  input.screenshotMarketPrice = '4173.165';
  input.charts[0].visiblePriceRange = { low: 4100, high: 4200 };
  input.charts[0].swingHighs = [4158, 4197];
  input.charts[0].swingLows = [4145, 4157];
  input.charts[0].recentCandleRanges = Array.from({ length: 20 }, () => 4.2);
  input.charts[1].visiblePriceRange = { low: 4100, high: 4200 };
  input.charts[1].swingHighs = [4158, 4197];
  input.charts[1].swingLows = [4145, 4157];
  input.charts[1].recentCandleRanges = Array.from({ length: 20 }, () => 4.2);
  const result = resultFor(input);
  assert.equal(result.trade, 'BUY', result.warnings);
  assert.equal(result.status, 'PLANNED');
  assert.equal(result.entryType, 'BUY LIMIT');
  assert.equal(result.entry, '4157.00');
  assert.ok(Math.abs(Number(result.stopLoss) - 4143) <= 0.2);
  assert.equal(result.tp1, '4197.00');
  assert.ok(Math.abs(Number(result.riskReward.split(':')[1]) - 2.84) < 0.1);
  assert.equal(result.limitExpiryCandles, 8);
  assert.equal(result.limitExpiryMinutes, 120);
});

test('SELL LIMIT selects a visible retest, structural stop, and support target', () => {
  const input = setup('SELL');
  for (const chart of input.charts) {
    chart.swingHighs = [1.0770, 1.0756, 1.0752];
    chart.swingLows = [1.0760, 1.0755, 1.0732];
    chart.recentCandleRanges = Array.from({ length: 20 }, () => 0.001);
  }
  const result = resultFor(input);
  assert.equal(result.trade, 'SELL');
  assert.equal(result.status, 'PLANNED');
  assert.equal(result.entryType, 'SELL LIMIT');
  assert.equal(result.entry, '1.07520');
  assert.equal(result.tp1, '1.07320');
  assert.ok(Number(result.riskReward.split(':')[1]) >= 1.5);
  assert.equal(result.limitExpiryCandles, 8);
});

test('shows N/A support and resistance only when no swing levels were returned', () => {
  const input = setup('BUY');
  input.trade = 'WAIT';
  for (const chart of input.charts) {
    chart.swingHighs = [];
    chart.swingLows = [];
  }
  const result = resultFor(input);
  assert.equal(result.support, 'N/A');
  assert.equal(result.resistance, 'N/A');
});
