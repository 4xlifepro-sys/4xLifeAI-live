import assert from 'node:assert/strict';
import test from 'node:test';
import { aggregateCandles, floatingPnl, type Timeframe, type Trade } from '../domain';
import { parseGoldCsv } from './csv';
import { advanceMinuteTrades, replayBucket } from './replay';
import { createSimulatedDataSet, exportSimulatedCsv, generateSimulatedCandles, importSimulatedCsv, simulatedCandlesForTimeframe, simulatedFilename } from './simulatedCandles';

const parameters = { start: 1_577_865_600, count: 1_440, seed: 42 };

test('simulated candles are reproducible, independent, ordered and have valid OHLC', () => {
  const candles = generateSimulatedCandles(parameters);
  assert.deepEqual(candles, generateSimulatedCandles(parameters));
  assert.notDeepEqual(candles, generateSimulatedCandles({ ...parameters, seed: 43 }));
  assert.equal(candles.length, 1_440);
  candles.forEach((candle, index) => {
    assert.equal(candle.time, parameters.start + index * 60);
    assert.ok(candle.high >= Math.max(candle.open, candle.close, candle.low));
    assert.ok(candle.low <= Math.min(candle.open, candle.close, candle.high));
    assert.ok(candle.low > 0);
    if (index) assert.equal(candle.open, candles[index - 1].close);
  });
});

test('M1 M5 M15 H1 and H4 are aggregated from the same source', () => {
  const candles = generateSimulatedCandles(parameters);
  for (const [timeframe, minutes] of [['M1', 1], ['M5', 5], ['M15', 15], ['H1', 60], ['H4', 240]] as [Timeframe, number][]) {
    const result = simulatedCandlesForTimeframe(candles, timeframe);
    assert.equal(result.length, candles.length / minutes);
    assert.deepEqual(result, aggregateCandles(candles, timeframe));
    assert.equal(result[0].open, candles[0].open);
    assert.equal(result[0].close, candles[minutes - 1].close);
    assert.equal(result[0].high, Math.max(...candles.slice(0, minutes).map(candle => candle.high)));
    assert.equal(result[0].low, Math.min(...candles.slice(0, minutes).map(candle => candle.low)));
    assert.equal(replayBucket(candles[minutes - 1].time, timeframe), result[0].time);
  }
});

test('simulated CSV round trips and keeps the requested format', () => {
  const dataset = createSimulatedDataSet(parameters);
  const csv = exportSimulatedCsv(dataset.candles);
  assert.equal(csv.split('\r\n')[0], 'datetime,open,high,low,close,volume,real_volume,spread');
  assert.match(dataset.name, /SIMULATED/);
  assert.deepEqual(importSimulatedCsv(csv, dataset.name).candles, dataset.candles);
  assert.deepEqual(parseGoldCsv(csv, dataset.name).candles, dataset.candles);
  assert.throws(() => importSimulatedCsv(csv, 'XAUUSD.csv'), /Only original SIMULATED/);
  assert.throws(() => importSimulatedCsv(csv.replace(',2500.000,', ',2600.000,'), dataset.name), /does not match/);
  assert.throws(() => importSimulatedCsv(csv, simulatedFilename({ ...parameters, seed: 43 })), /does not match/);
  assert.throws(() => generateSimulatedCandles({ ...parameters, count: 43_201 }), /Invalid/);
});

test('strategy trade execution uses simulated candles and preserves P&L arithmetic', () => {
  const candle = generateSimulatedCandles(parameters)[1];
  const trade: Trade = { id: 'trade', side: 'buy', status: 'open', orderKind: 'market', openedAt: candle.time - 60, entryPrice: candle.open, takeProfit: candle.high, contractSize: 100, lots: 0.1, remainingLots: 0.1, realizedPnl: 0 };
  const [closed] = advanceMinuteTrades([trade], candle, 0, 1, 0, 0);
  assert.equal(closed.status, 'closed');
  assert.equal(closed.exitPrice, candle.high);
  assert.ok(Math.abs((closed.pnl ?? 0) - (candle.high - candle.open) * 10) < 1e-9);
  assert.ok(Math.abs(floatingPnl(trade, candle.close, 0, 0) - (candle.close - candle.open) * 10) < 1e-9);
});
