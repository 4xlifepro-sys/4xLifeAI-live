import type { Candle, ReplaySymbol, Settings, Trade } from '../domain';
import { restoreIndicators } from './indicators';
import { restoreChartAppearance } from './chartAppearance';

const DATABASE_NAME = '4xlife-replay';
const DATABASE_VERSION = 1;
const CANDLE_STORE = 'datasets';
const SESSION_KEY = '4xlife-replay:session';

export type ReplayPartial = { index: number; progress: number; startTrades: Trade[] };
type PersistedSession = { settings: Settings; trades: Trade[]; fileName: string; sourceType?: 'simulated' | 'imported'; replayPartial?: ReplayPartial | null };

function storageKey(userId: string, symbol: ReplaySymbol = 'XAUUSD'): string {
  if (!userId) throw new Error('A signed-in user is required for Replay storage.');
  const key = encodeURIComponent(userId);
  return symbol === 'XAUUSD' ? key : `${key}:symbol:${symbol}`;
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(CANDLE_STORE)) request.result.createObjectStore(CANDLE_STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Could not open local candle storage.'));
  });
}

export async function saveCandles(userId: string, candles: Candle[], symbol: ReplaySymbol = 'XAUUSD'): Promise<void> {
  const database = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(CANDLE_STORE, 'readwrite');
    transaction.objectStore(CANDLE_STORE).put(candles, `active:${storageKey(userId, symbol)}`);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error('Could not save historical candles locally.'));
  });
  database.close();
}

export async function loadCandles(userId: string, symbol: ReplaySymbol = 'XAUUSD'): Promise<Candle[]> {
  const database = await openDatabase();
  const result = await new Promise<Candle[]>((resolve, reject) => {
    const request = database.transaction(CANDLE_STORE, 'readonly').objectStore(CANDLE_STORE).get(`active:${storageKey(userId, symbol)}`);
    request.onsuccess = () => resolve(Array.isArray(request.result) ? request.result as Candle[] : []);
    request.onerror = () => reject(request.error ?? new Error('Could not restore local candles.'));
  });
  database.close();
  return result;
}

export function saveSession(userId: string, session: PersistedSession, symbol: ReplaySymbol = 'XAUUSD'): void {
  localStorage.setItem(`${SESSION_KEY}:${storageKey(userId, symbol)}`, JSON.stringify(session));
}

export async function importLegacyReplay(userId: string): Promise<boolean> {
  const key = storageKey(userId);
  const legacySession = localStorage.getItem(SESSION_KEY);
  if (legacySession) {
    const parsed = JSON.parse(legacySession) as Partial<PersistedSession>;
    if (!parsed.settings || !Array.isArray(parsed.trades)) throw new Error('The older Replay session is invalid.');
  }
  const database = await openDatabase();
  try {
    const candles = await new Promise<Candle[]>((resolve, reject) => {
      const request = database.transaction(CANDLE_STORE, 'readonly').objectStore(CANDLE_STORE).get('active');
      request.onsuccess = () => resolve(Array.isArray(request.result) ? request.result as Candle[] : []);
      request.onerror = () => reject(request.error ?? new Error('Could not read older candles.'));
    });
    if (!legacySession && !candles.length) return false;
    if (!legacySession || !candles.length) throw new Error('Older Replay data is incomplete.');
    const timestamp = Date.now();
    const currentSession = localStorage.getItem(`${SESSION_KEY}:${key}`);
    if (currentSession) localStorage.setItem(`${SESSION_KEY}:${key}:backup:${timestamp}`, currentSession);
    if (candles.length) {
      await new Promise<void>((resolve, reject) => {
        const transaction = database.transaction(CANDLE_STORE, 'readwrite');
        const store = transaction.objectStore(CANDLE_STORE);
        const current = store.get(`active:${key}`);
        current.onsuccess = () => {
          if (current.result !== undefined) store.put(current.result, `backup:${key}:${timestamp}`);
          store.put(candles, `active:${key}`);
        };
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error ?? new Error('Could not copy older candles.'));
        transaction.onabort = () => reject(transaction.error ?? new Error('Could not copy older candles.'));
      });
    }
    if (legacySession) localStorage.setItem(`${SESSION_KEY}:${key}`, legacySession);
    return true;
  } finally {
    database.close();
  }
}

export function loadSession(userId: string, symbol: ReplaySymbol = 'XAUUSD'): PersistedSession | undefined {
  const raw = localStorage.getItem(`${SESSION_KEY}:${storageKey(userId, symbol)}`);
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw) as Partial<PersistedSession>;
    if (!parsed.settings || !Array.isArray(parsed.trades)) return undefined;
    const chartPanes = Array.isArray(parsed.settings.chartPanes) ? parsed.settings.chartPanes.map(pane => ({ ...pane, chartAppearance: restoreChartAppearance(pane.chartAppearance), indicators: restoreIndicators(pane) })) : [];
    const partial = parsed.replayPartial;
    const replayPartial = partial && Number.isInteger(partial.index) && partial.index === parsed.settings.cursor + 1 && Number.isFinite(partial.progress) && partial.progress >= 0 && partial.progress < 1 && Array.isArray(partial.startTrades) ? partial : null;
    return { settings: { ...parsed.settings, chartAppearance: restoreChartAppearance(parsed.settings.chartAppearance), chartPanes, indicators: restoreIndicators(parsed.settings) }, trades: parsed.trades, fileName: typeof parsed.fileName === 'string' ? parsed.fileName : '', sourceType: parsed.sourceType === 'imported' ? 'imported' : 'simulated', replayPartial };
  } catch {
    return undefined;
  }
}
