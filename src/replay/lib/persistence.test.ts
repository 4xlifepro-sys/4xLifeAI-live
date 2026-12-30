import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';
import { DEFAULT_SETTINGS } from '../domain';
import { importLegacyReplay, loadCandles, loadSession, saveCandles, saveSession } from './persistence';

class MemoryStorage implements Storage {
  private values = new Map<string, string>();
  get length() { return this.values.size; }
  clear() { this.values.clear(); }
  getItem(key: string) { return this.values.get(key) ?? null; }
  key(index: number) { return [...this.values.keys()][index] ?? null; }
  removeItem(key: string) { this.values.delete(key); }
  setItem(key: string, value: string) { this.values.set(key, String(value)); }
}

Object.defineProperty(globalThis, 'localStorage', { value: new MemoryStorage() });
const candle = { time: 1000, open: 100, high: 102, low: 99, close: 101, volume: 1 };
const session = { settings: DEFAULT_SETTINGS, trades: [], fileName: 'gold.csv' };

async function writeLegacyCandles() {
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('4xlife-replay', 1);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction('datasets', 'readwrite');
    transaction.objectStore('datasets').put([candle], 'active');
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
  });
  database.close();
}

test('sessions and candle datasets remain isolated by user', async () => {
  saveSession('user-a', session);
  await saveCandles('user-a', [candle]);
  assert.equal(loadSession('user-a')?.fileName, 'gold.csv');
  assert.equal(loadSession('user-b'), undefined);
  assert.deepEqual(await loadCandles('user-a'), [candle]);
  assert.deepEqual(await loadCandles('user-b'), []);
  assert.throws(() => saveSession('', session));
});

test('explicit legacy import preserves original data and backs up the target session', async () => {
  const oldSession = JSON.stringify({ ...session, fileName: 'older.csv' });
  localStorage.setItem('4xlife-replay:session', oldSession);
  await writeLegacyCandles();
  saveSession('user-b', session);
  assert.equal(await importLegacyReplay('user-b'), true);
  assert.equal(loadSession('user-b')?.fileName, 'older.csv');
  assert.deepEqual(await loadCandles('user-b'), [candle]);
  assert.equal(localStorage.getItem('4xlife-replay:session'), oldSession);
  assert.ok(Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index)).some(key => key?.startsWith('4xlife-replay:session:user-b:backup:')));
  assert.equal(loadSession('user-a')?.fileName, 'gold.csv');
});

test('incomplete legacy data cannot be mixed with an existing workspace', async () => {
  localStorage.removeItem('4xlife-replay:session');
  const current = loadSession('user-b');
  await assert.rejects(importLegacyReplay('user-b'), /incomplete/);
  assert.deepEqual(loadSession('user-b'), current);
  assert.deepEqual(await loadCandles('user-b'), [candle]);
});
