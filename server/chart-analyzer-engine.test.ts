import assert from 'node:assert/strict';
import test from 'node:test';
import { applyChartAnalyzerEngine, normalizeChartTimeframe } from './chart-analyzer-engine.js';
import type { ScreenshotCandle, SetupChartEvidence } from './chart-analyzer-setups.js';

const balancedCandles: ScreenshotCandle[] = Array.from({ length: 6 }, () => ({ open: 100, high: 100.25, low: 99.75, close: 100 }));
const balancedRanges = Array.from({ length: 20 }, () => 0.5);

function chart(timeframe: string, direction: 'BUY' | 'SELL' = 'BUY'): SetupChartEvidence {
  return {
    timeframe,
    visiblePriceRange: { low: 90, high: 110 },
    swingHighs: direction === 'BUY' ? [101, 102] : [102, 100.6],
    swingLows: direction === 'BUY' ? [98.5, 99.2] : [100.1, 99.2],
    recentCandleRanges: [...balancedRanges],
    recentCandles: [...balancedCandles],
  };
}

function analysis(charts: SetupChartEvidence[], price = '100') {
  return {
    instrument: 'EURUSD',
    timeframe: charts.map((item) => String(item.timeframe)).join('/'),
    trend: 'Unverified model label',
    trade: 'WAIT',
    screenshotMarketPrice: price,
    entry: price,
    stopLoss: 'N/A',
    tp1: 'N/A',
    tp2: 'N/A',
    tp3: 'N/A',
    riskReward: 'N/A',
    confidence: 78,
    reasoning: "Gemini's decision is advisory.",
    warnings: '',
    charts,
  };
}

test('server validates BUY from visible trend structure when Gemini says WAIT', () => {
  const result = applyChartAnalyzerEngine(analysis([chart('1H'), chart('15M')]), ['1H', '15M']);
  assert.equal(result.trade, 'BUY');
  assert.equal(result.status, 'READY');
  assert.equal(result.entry, '100.00000');
  assert.equal(result.stopLoss, '99.15000');
  assert.equal(result.tp1, '101.00000');
  assert.ok(Number(result.confidence) <= 80);
  assert.equal(result.strategyDiagnostics.selectedSetup, 'trend_continuation');
});

test('server derives SELL from falling visible swing sequence and computes real R:R', () => {
  const result = applyChartAnalyzerEngine(analysis([chart('1H', 'SELL'), chart('15M', 'SELL')]), ['1H', '15M']);
  assert.equal(result.trade, 'SELL');
  assert.equal(result.stopLoss, '100.65000');
  assert.equal(result.tp1, '99.20000');
  assert.match(result.riskReward, /^1:1\./);
});

test('timeframes are ordered by duration without a fixed ratio restriction', () => {
  const input = analysis([chart('1H'), chart('2H')]);
  const result = applyChartAnalyzerEngine(input, ['1H', '2H']);
  assert.equal(result.timeframe, '2H/1H');
  assert.equal(result.trade, 'BUY');
});

test('fails closed when two uploaded screenshots lack matching chart evidence', () => {
  const result = applyChartAnalyzerEngine(analysis([chart('1H')]), ['1H', '15M']);
  assert.equal(result.trade, 'WAIT');
  assert.match(result.waitReason, /timeframe|chart details/i);
});

test('fails closed with a specific data reason when the right-axis price is unreadable', () => {
  const result = applyChartAnalyzerEngine(analysis([chart('1H')], 'N/A'), ['1H']);
  assert.equal(result.trade, 'WAIT');
  assert.equal(result.confidence, 0);
  assert.match(result.waitReason, /right-axis price is unreadable/i);
  assert.equal(result.support, 'N/A');
});

test('WAIT keeps server-selected visible levels and gives an exact no-setup reason', () => {
  const unclear = chart('15M');
  unclear.swingHighs = [102, 101];
  unclear.swingLows = [98, 99];
  const result = applyChartAnalyzerEngine(analysis([unclear]), ['15M']);
  assert.equal(result.trade, 'WAIT');
  assert.equal(result.support, '99.00000');
  assert.equal(result.resistance, '101.00000');
  assert.match(result.waitReason, /setup|swing|visible/i);
});

test('a validated rejection can be evaluated independently when timeframes conflict', () => {
  const higher = chart('1H', 'SELL');
  higher.swingHighs = [105, 104];
  const entry = chart('15M', 'BUY');
  entry.swingHighs = [102, 103];
  const candles = [...(entry.recentCandles as ScreenshotCandle[])];
  candles[candles.length - 1] = { open: 99.6, high: 100.2, low: 98.8, close: 99.8 };
  entry.recentCandles = candles;
  entry.recentCandleRanges = [...balancedRanges.slice(0, -1), 1.4];
  const result = applyChartAnalyzerEngine(analysis([higher, entry]), ['1H', '15M']);
  assert.equal(result.tfStatus, 'CONFLICT');
  assert.equal(result.trade, 'BUY', result.waitReason);
  assert.match(result.warnings, /counter-context/i);
});

test('rejects a recent extreme candle spike', () => {
  const entry = chart('15M');
  entry.recentCandleRanges = [...balancedRanges.slice(0, -3), 2, 0.5, 0.5];
  const result = applyChartAnalyzerEngine(analysis([entry]), ['15M']);
  assert.equal(result.trade, 'WAIT');
  assert.match(result.waitReason, /3x|spike|volatility/i);
});

test('rejects stops outside the validated average-range band', () => {
  const tooTight = chart('15M');
  tooTight.swingLows = [99.9, 99.95];
  const tightResult = applyChartAnalyzerEngine(analysis([tooTight]), ['15M']);
  assert.equal(tightResult.trade, 'WAIT');
  assert.match(tightResult.waitReason, /stop distance/i);

  const tooWide = chart('15M', 'SELL');
  tooWide.swingHighs = [104, 103];
  tooWide.swingLows = [99, 98];
  const wideResult = applyChartAnalyzerEngine(analysis([tooWide]), ['15M']);
  assert.equal(wideResult.trade, 'WAIT');
  assert.match(wideResult.waitReason, /stop distance/i);
});

test('normalizes common timeframe aliases', () => {
  for (const [alias, canonical] of [
    ['H1', '1H'], ['1h', '1H'], ['M15', '15M'], ['15', '15M'], ['15m', '15M'],
    ['60', '1H'], ['H4', '4H'], ['4h', '4H'], ['D', '1D'], ['1D', '1D'],
  ]) {
    assert.equal(normalizeChartTimeframe(alias), canonical);
  }
  assert.equal(normalizeChartTimeframe('unreadable'), null);
});

test('formats Gold to two decimals and JPY to three decimals', () => {
  const gold = analysis([chart('15M')], '4054.675');
  gold.instrument = 'XAUUSD';
  const goldResult = applyChartAnalyzerEngine(gold, ['15M']);
  assert.equal(goldResult.entry, '4054.68');

  const jpy = analysis([chart('15M')], '150.1234');
  jpy.instrument = 'USDJPY';
  const jpyResult = applyChartAnalyzerEngine(jpy, ['15M']);
  assert.equal(jpyResult.entry, '150.123');
});

test('does not leak Gemini confidence into a genuine WAIT result', () => {
  const chartWithNoStructure = chart('15M');
  chartWithNoStructure.swingHighs = [101, 101];
  chartWithNoStructure.swingLows = [99, 99];
  const result = applyChartAnalyzerEngine(analysis([chartWithNoStructure]), ['15M']);
  assert.equal(result.trade, 'WAIT');
  assert.ok(Number(result.confidence) <= 30);
  assert.notEqual(result.confidence, 78);
  assert.equal(result.waitReason, result.warnings);
});
