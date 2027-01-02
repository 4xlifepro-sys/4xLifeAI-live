import test from 'node:test';
import assert from 'node:assert/strict';
import { importXauusdM1Csv } from './importedCandles';

const header = 'datetime,open,high,low,close,volume,real_volume,spread';
const first = '2026-01-05 00:00:00,2500,2502,2499,2501,10,0,260';
const second = '2026-01-05 00:01:00,2501,2503,2500,2502,11,0,12';

test('imports minute candles locally with the specified columns', () => {
  const dataset = importXauusdM1Csv(`${header}\n${first}\n${second}\n`, 'XAUUSD.csv');
  assert.equal(dataset.timeframe, 'M1');
  assert.deepEqual(dataset.candles[0], { time: Date.parse('2026-01-05T00:00:00Z') / 1000, open: 2500, high: 2502, low: 2499, close: 2501, volume: 10, spread: 0.26 });
  assert.equal(dataset.candles[1].close, 2502);
  assert.equal(dataset.candles[1].spread, 0.012);
  assert.equal(dataset.pricePrecision, 3);
});

test('rejects malformed headers, candles, duplicate times and other symbols', () => {
  assert.throws(() => importXauusdM1Csv(`datetime,open,high,low,close\n${first}\n${second}`, 'gold.csv'), /CSV columns/);
  assert.throws(() => importXauusdM1Csv(`${header}\n${first}\n${first}`, 'gold.csv'), /duplicate/);
  assert.throws(() => importXauusdM1Csv(`${header}\n${first}\n2026-01-05 00:01:00,2501,2400,2500,2502,11,0,12`, 'gold.csv'), /invalid/);
  assert.throws(() => importXauusdM1Csv(`${header}\n${first}\n${second}`, 'EURUSD_M1.csv'), /Select EURUSD/);
  assert.throws(() => importXauusdM1Csv(`${header}\n${first}\n${second.replace(',0,12', ',0,-1')}`, 'gold.csv'), /invalid/);
  assert.throws(() => importXauusdM1Csv(`${header}\n${first}\n${second.replace(',0,12', ',0,')}`, 'gold.csv'), /invalid/);
  assert.throws(() => importXauusdM1Csv(`${header}\n${first}\n2026-01-05 00:05:00,2501,2503,2500,2502,11,0,12`, 'gold.csv'), /M1/);
  assert.throws(() => importXauusdM1Csv(`${header}\n${first}\n2026-01-05 00:01:30,2501,2503,2500,2502,11,0,12`, 'gold.csv'), /M1/);
});

test('retains missing minutes instead of generating candles', () => {
  const fourth = '2026-01-05 00:03:00,2502,2504,2501,2503,12,0,12';
  const dataset = importXauusdM1Csv(`${header}\n${first}\n${second}\n${fourth}`, 'gold.csv');
  assert.equal(dataset.gapCount, 1);
  assert.equal(dataset.candles.length, 3);
  assert.equal(dataset.candles[2].time - dataset.candles[1].time, 120);
});
