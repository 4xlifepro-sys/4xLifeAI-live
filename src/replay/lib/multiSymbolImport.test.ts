import test from 'node:test';
import assert from 'node:assert/strict';
import { REPLAY_SYMBOLS } from '../domain';
import { importReplayM1Csv } from './importedCandles';

const header = '<DATE>\t<TIME>\t<OPEN>\t<HIGH>\t<LOW>\t<CLOSE>\t<TICKVOL>\t<VOL>\t<SPREAD>';
const forex = `${header}\n2026.07.27\t05:48:00\t1.14044\t1.14047\t1.14042\t1.14046\t10\t0\t8\n2026.07.27\t05:49:00\t1.14046\t1.14051\t1.14045\t1.14049\t19\t0\t8\n`;
const gold = `${header}\n2026.07.27\t05:48:00\t2500.000\t2502.000\t2499.000\t2501.000\t10\t0\t260\n2026.07.27\t05:49:00\t2501.000\t2503.000\t2500.000\t2502.000\t19\t0\t260\n`;

test('all supported pairs accept their own MT5 M1 files', () => {
  for (const symbol of REPLAY_SYMBOLS) {
    const dataset = importReplayM1Csv(symbol === 'XAUUSD' ? gold : forex, `${symbol}m_M1.csv`, symbol);
    assert.equal(dataset.candles.length, 2);
    assert.equal(dataset.timeframe, 'M1');
    assert.equal(dataset.candles[0].time, Date.parse('2026-07-27T05:48:00Z') / 1000);
    if (symbol === 'XAUUSD') assert.equal(dataset.candles[0].spread, 0.26);
    else {
      assert.equal(dataset.candles[0].open, 1.14044);
      assert.equal(dataset.pricePrecision, 5);
      assert.equal(dataset.candles[0].spread, undefined);
    }
  }
});

test('wrong symbols and invalid or duplicate candles are rejected', () => {
  assert.throws(() => importReplayM1Csv(forex, 'EURUSDm_M1.csv', 'USDJPY'), /Select EURUSD/);
  assert.throws(() => importReplayM1Csv(`${forex}${forex.split('\n')[1]}\n`, 'EURUSDm_M1.csv', 'EURUSD'), /duplicate/);
  assert.throws(() => importReplayM1Csv(forex.replace('1.14047', '1.10000'), 'EURUSDm_M1.csv', 'EURUSD'), /invalid/);
  assert.throws(() => importReplayM1Csv(gold.replace('\t260', '\t-1'), 'XAUUSDm_M1.csv', 'XAUUSD'), /invalid/);
});
