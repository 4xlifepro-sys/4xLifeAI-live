import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';
import { DEFAULT_SETTINGS } from '../domain';
import { loadCandles, loadSession, saveCandles, saveSession } from './persistence';

const sessions = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', { value: {
  setItem: (key: string, value: string) => sessions.set(key, value),
  getItem: (key: string) => sessions.get(key) ?? null,
} });
const gold = { time: 1000, open: 100, high: 102, low: 99, close: 101, volume: 1 };
const euro = { time: 1000, open: 1, high: 1.1, low: 0.9, close: 1.05, volume: 10 };

test('candle storage separates users and selected symbols while preserving gold', async () => {
  await saveCandles('owner', [gold]);
  await saveCandles('owner', [euro], 'EURUSD');
  assert.deepEqual(await loadCandles('owner'), [gold]);
  assert.deepEqual(await loadCandles('owner', 'EURUSD'), [euro]);
  assert.deepEqual(await loadCandles('owner', 'GBPUSD'), []);
  assert.deepEqual(await loadCandles('other', 'EURUSD'), []);
  const goldSession = { settings: DEFAULT_SETTINGS, trades: [], fileName: 'gold.csv' };
  const euroSession = { settings: DEFAULT_SETTINGS, trades: [], fileName: 'euro.csv' };
  saveSession('owner', goldSession);
  saveSession('owner', euroSession, 'EURUSD');
  assert.equal(loadSession('owner')?.fileName, 'gold.csv');
  assert.equal(loadSession('owner', 'EURUSD')?.fileName, 'euro.csv');
  assert.equal(loadSession('other', 'EURUSD'), undefined);
});
