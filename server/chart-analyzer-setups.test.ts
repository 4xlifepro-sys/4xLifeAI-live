import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateScreenshotSetups, type ScreenshotCandle, type SetupChartEvidence } from './chart-analyzer-setups.js';

function chart(): SetupChartEvidence {
  const candles: ScreenshotCandle[] = Array.from({ length: 6 }, () => ({ open: 100, high: 100.25, low: 99.75, close: 100 }));
  return {
    timeframe: '15M',
    visiblePriceRange: { low: 90, high: 110 },
    swingHighs: [102, 104],
    swingLows: [97, 99],
    recentCandles: candles,
    recentCandleRanges: candles.map((candle) => candle.high - candle.low),
  };
}

function setupWith(lastCandles: ScreenshotCandle[], price: number, options: Partial<SetupChartEvidence> = {}) {
  const entry = chart();
  const candles = [...(entry.recentCandles as ScreenshotCandle[]).slice(0, 6 - lastCandles.length), ...lastCandles];
  Object.assign(entry, options, {
    recentCandles: candles,
    recentCandleRanges: candles.map((candle) => candle.high - candle.low),
  });
  const higher = { ...chart(), timeframe: '1H' };
  return evaluateScreenshotSetups([higher, entry], price);
}

function hasType(result: ReturnType<typeof evaluateScreenshotSetups>, type: string, direction: string) {
  return result.candidates.some((candidate) => candidate.type === type && candidate.direction === direction);
}

test('evaluates trend continuation independently when swing structures agree', () => {
  const higher = { ...chart(), timeframe: '1H' };
  const result = evaluateScreenshotSetups([higher, chart()], 100);
  assert.ok(hasType(result, 'trend_continuation', 'BUY'));
});

test('detects support rejection from a visible swing and validated wick candle', () => {
  const last = { open: 99.6, high: 100.2, low: 98.8, close: 99.8 };
  const result = setupWith([last], 100);
  assert.ok(hasType(result, 'support_resistance_rejection', 'BUY'));
});

test('detects resistance rejection independently of higher-timeframe trend', () => {
  const last = { open: 104.2, high: 104.8, low: 103.6, close: 103.8 };
  const result = setupWith([last], 103.5, { swingHighs: [104, 103] });
  assert.ok(hasType(result, 'support_resistance_rejection', 'SELL'));
});

test('detects a confirmed pullback into visible support', () => {
  const candles = [
    { open: 100.1, high: 100.2, low: 99.0, close: 99.5 },
    { open: 99.5, high: 100.5, low: 99.2, close: 100.3 },
  ];
  const result = setupWith(candles, 100, { swingLows: [99, 98] });
  assert.ok(hasType(result, 'pullback', 'BUY'));
});

test('detects a visible breakout followed by a retest', () => {
  const candles = [
    { open: 98.7, high: 99.0, low: 98.5, close: 98.8 },
    { open: 100.1, high: 100.4, low: 100.0, close: 100.2 },
    { open: 100.1, high: 100.5, low: 99.9, close: 100.3 },
  ];
  const result = setupWith(candles, 100.3, { swingHighs: [100, 99] });
  assert.ok(hasType(result, 'breakout_retest', 'BUY'));
});

test('detects a liquidity sweep and close back through a visible swing', () => {
  const last = { open: 99.5, high: 100.0, low: 98.8, close: 99.8 };
  const result = setupWith([last], 99.8);
  assert.ok(hasType(result, 'liquidity_sweep', 'BUY'));
});

test('detects a market structure shift on a close through a visible swing high', () => {
  const candles = [
    { open: 100, high: 100.3, low: 99.8, close: 100.1 },
    { open: 100.1, high: 101.0, low: 99.9, close: 100.9 },
    { open: 100.9, high: 101.4, low: 100.8, close: 101.3 },
  ];
  const result = setupWith(candles, 101.3, { swingHighs: [100.5, 101] });
  assert.ok(hasType(result, 'market_structure_shift', 'BUY'));
});

test('detects three-candle directional momentum', () => {
  const candles = [
    { open: 99.5, high: 100.0, low: 99.5, close: 99.9 },
    { open: 99.9, high: 100.4, low: 99.8, close: 100.3 },
    { open: 100.3, high: 100.8, low: 100.2, close: 100.7 },
  ];
  const result = setupWith(candles, 100.7);
  assert.ok(hasType(result, 'momentum', 'BUY'));
});

test('detects a reversal engulfing candle at nearby visible support', () => {
  const candles = [
    { open: 100, high: 100.1, low: 99.4, close: 99.5 },
    { open: 99.4, high: 100.2, low: 99.2, close: 100.1 },
  ];
  const result = setupWith(candles, 100.1, { swingLows: [99.5, 98] });
  assert.ok(hasType(result, 'reversal', 'BUY'));
});

test('keeps structure candidates independent when OHLC evidence is missing or invalid', () => {
  const missing = chart();
  delete missing.recentCandles;
  const missingResult = evaluateScreenshotSetups([missing], 100);
  assert.equal(missingResult.candidates.length, 1);
  assert.ok(missingResult.candidates.every((candidate) => candidate.type === 'trend_continuation'));
  assert.equal(missingResult.rejections.length, 7);
  assert.ok(missingResult.rejections.every((rejection) => rejection.reason.includes('validated OHLC')));

  const inconsistent = chart();
  inconsistent.recentCandles = Array.from({ length: 6 }, () => ({ open: 100, high: 101, low: 99, close: 100 }));
  const invalidResult = evaluateScreenshotSetups([inconsistent], 100);
  assert.ok(invalidResult.rejections.some((rejection) => rejection.reason.includes('validated OHLC')));
});
