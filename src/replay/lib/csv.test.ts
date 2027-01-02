import test from 'node:test';
import assert from 'node:assert/strict';
import { REPLAY_SYMBOLS } from '../domain';
import { parseGoldCsv } from './csv';

const mt5 = '<DATE>\t<TIME>\t<OPEN>\t<HIGH>\t<LOW>\t<CLOSE>\t<TICKVOL>\t<VOL>\t<SPREAD>\n2026.07.27\t05:48:00\t1.14044\t1.14047\t1.14042\t1.14046\t10\t0\t8\n2026.07.27\t05:49:00\t1.14046\t1.14051\t1.14045\t1.14049\t19\t0\t8\n';

test('all supported symbols import MT5 tab-separated bars', () => {
  assert.equal(REPLAY_SYMBOLS.length, 11);
  for (const symbol of REPLAY_SYMBOLS) {
    const result = parseGoldCsv(mt5, `${symbol}m_M1.csv`, symbol);
    assert.equal(result.candles.length, 2);
    assert.equal(result.candles[0].time, Date.parse('2026-07-27T05:48:00Z') / 1000);
    assert.equal(result.candles[0].open, 1.14044);
    assert.equal(result.candles[0].volume, 10);
    assert.equal(result.timeframe, 'M1');
  }
});

test('incorrect and mixed instruments cannot be silently labeled as another pair', () => {
  assert.throws(() => parseGoldCsv(mt5, 'EURUSDm_M1.csv', 'XAUUSD'), /Select EURUSD/);
  const csv = 'symbol,datetime,open,high,low,close\nEURUSDm,2026-07-27T05:48:00Z,1,2,0.9,1.1\nGBPUSD,2026-07-27T05:49:00Z,1,2,0.9,1.1\n';
  const result = parseGoldCsv(csv, 'bars.csv', 'EURUSD');
  assert.equal(result.candles.length, 1);
  assert.equal(result.otherSymbolRows, 1);
});

test('existing gold CSV continues to work and rejects duplicates', () => {
  const csv = 'datetime,open,high,low,close,volume\n2026-09-18T08:27:00Z,4389.417,4390.321,4388.918,4389.320,194\n2026-09-18T08:27:00Z,4389.417,4390.321,4388.918,4389.320,194\n';
  const result = parseGoldCsv(csv, 'gold.csv');
  assert.equal(result.candles.length, 1);
  assert.equal(result.duplicateRows, 1);
  assert.equal(result.candles[0].close, 4389.32);
});
