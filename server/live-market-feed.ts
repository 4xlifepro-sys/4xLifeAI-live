import { Candle } from '../src/types.js';
import { connect, TrendbarPeriod } from 'ctrader-ts';

export { TrendbarPeriod };

const htfCache: Record<string, {data: Candle[], timestamp: number}> = {};
const HTF_CACHE_TTL = 60 * 60 * 1000; // 1 hour
let ctClient: any = null;
let connectingPromise: Promise<any> | null = null;

function getPeriod(interval: '1min' | '5min' | '15min' | '1h' | '4h') {
  if (interval === '1min') return TrendbarPeriod.M1;
  if (interval === '5min') return TrendbarPeriod.M5;
  if (interval === '15min') return TrendbarPeriod.M15;
  if (interval === '1h') return TrendbarPeriod.H1;
  return TrendbarPeriod.H4;
}

function decodePrice(value: any, digits: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return NaN;
  if (n === 0) return 0;
  return n / Math.pow(10, digits);
}

export function decodeTrendbar(bar: any, _digits: number): { timestamp: string; open: number; high: number; low: number; close: number } | null {
  // cTrader trendbars are scaled by a fixed factor of 100000 across all symbols.
  // Verified empirically against live BTCUSD, ETHUSD, SOLUSD, XAUUSD, XAGUSD, FX pairs.
  const SCALE = 100000;

  const low = Number(bar.low ?? bar.lowPrice) / SCALE;

  const deltaOpen  = Number(bar.deltaOpen  ?? 0) / SCALE;
  const deltaHigh  = Number(bar.deltaHigh  ?? 0) / SCALE;
  const deltaClose = Number(bar.deltaClose ?? 0) / SCALE;

  let open  = Number.isFinite(deltaOpen)  ? low + deltaOpen  : low;
  let high  = Number.isFinite(deltaHigh)  ? low + deltaHigh  : low;
  const close = Number.isFinite(deltaClose) ? low + deltaClose : low;

  if (Number.isFinite(Number(bar.open)) || Number.isFinite(Number(bar.openPrice))) {
    open = Number(bar.open ?? bar.openPrice) / SCALE;
  }
  if (Number.isFinite(Number(bar.high)) || Number.isFinite(Number(bar.highPrice))) {
    high = Number(bar.high ?? bar.highPrice) / SCALE;
  }

  if (![open, high, low, close].every(Number.isFinite)) {
    return null;
  }

  const timestampCandidate =
    bar.timestamp ??
    bar.time ??
    (typeof bar.utcTimestampInMinutes === 'number' ? bar.utcTimestampInMinutes * 60000 : null);

  const parsedTimestamp = typeof timestampCandidate === 'number'
    ? new Date(timestampCandidate)
    : new Date(timestampCandidate ? String(timestampCandidate) : Date.now());

  return {
    timestamp: parsedTimestamp.toISOString(),
    open,
    high,
    low,
    close
  };
}

function toCandle(bar: any): Candle | null {
  const digits = Number(bar.digits ?? 5);
  return decodeTrendbar(bar, digits);
}

export function getMissingCTraderCredentialNames(): string[] {
  const missingCredentials = ['CTRADER_CLIENT_ID', 'CTRADER_CLIENT_SECRET', 'CTRADER_ACCESS_TOKEN', 'CTRADER_ACCOUNT_ID']
    .filter(name => !process.env[name]?.trim());
  if (!missingCredentials.includes('CTRADER_ACCOUNT_ID') && !/^\d+$/.test(process.env.CTRADER_ACCOUNT_ID || '')) {
    missingCredentials.push('CTRADER_ACCOUNT_ID');
  }
  return missingCredentials;
}

async function getClient() {
  if (ctClient) return ctClient;
  if (connectingPromise) return connectingPromise;

  const missingCredentials = getMissingCTraderCredentialNames();
  if (missingCredentials.length > 0) {
    throw new Error(`Missing required cTrader environment variables: ${missingCredentials.join(', ')}`);
  }

  const accountId = Number(process.env.CTRADER_ACCOUNT_ID);
  const accessToken = process.env.CTRADER_ACCESS_TOKEN;
  const environment = (process.env.CTRADER_ENVIRONMENT || 'demo') as any;

  connectingPromise = connect({
    environment,
    accountId,
    accessToken,
    requestTimeoutMs: 45000
  } as any).then(client => {
    ctClient = client;
    console.log(`[MarketFeed] Connected (${environment})`);
    return client;
  }).finally(() => {
    connectingPromise = null;
  });

  return connectingPromise;
}

let symbolsCache: any[] | null = null;
let symbolInfoCache: Record<string, any> = {};

export async function getLatestPrice(pair: string): Promise<{ pair: string; price: number | null; digits: number | null; timestamp: number; raw?: any; error?: string }> {
  const result: { pair: string; price: number | null; digits: number | null; timestamp: number; raw?: any; error?: string } = {
    pair,
    price: null,
    digits: null,
    timestamp: 0
  };

  try {
    const client = await getClient();
    if (!symbolsCache) {
      symbolsCache = await client.getSymbols();
    }
    const symbol = symbolsCache.find((item: any) => item.symbolName === pair || item.name === pair || item.symbol === pair);
    if (!symbol) {
      result.error = 'symbol_not_found';
      return result;
    }
    const symbolId = symbol.symbolId;
    const trendbarResp = await client.raw.market.getTrendbars({
      symbolId,
      period: TrendbarPeriod.M1,
      count: 2
    });
    const bars = Array.isArray(trendbarResp) ? trendbarResp : trendbarResp?.trendbars || [];
    if (!bars.length) {
      result.error = 'no_trendbars';
      return result;
    }
    const last = bars[bars.length - 1];
    if (!symbolInfoCache[pair]) {
      symbolInfoCache[pair] = await client.getSymbolInfo(pair).catch(() => null);
    }
    const full = symbolInfoCache[pair];
    const digits = Number(full?.digits ?? symbol?.digits ?? 5);
    result.digits = digits;
    result.raw = { last, full: { symbolId: full?.symbolId, digits: full?.digits, name: full?.symbolName } };
    const decoded = decodeTrendbar(last, digits);
    const quoteTimestamp = decoded ? Date.parse(decoded.timestamp) : NaN;
    if (!Number.isFinite(quoteTimestamp) || quoteTimestamp <= 0) {
      result.error = 'quote_timestamp_unavailable';
    } else if (decoded && Number.isFinite(decoded.close)) {
      result.price = decoded.close;
      result.timestamp = quoteTimestamp;
    } else {
      result.error = 'invalid_close';
    }
    return result;
  } catch (error: any) {
    result.error = error?.message || 'unknown';
    return result;
  }
}

export async function fetchCandles(pair: string, interval: '1min' | '5min' | '15min' | '1h' | '4h'): Promise<Candle[] | null> {
  if (interval === '4h' && htfCache[pair] && (Date.now() - htfCache[pair].timestamp < HTF_CACHE_TTL)) {
      return htfCache[pair].data;
  }

  try {
    const client = await getClient();
    const symbols = await client.getSymbols();
    const symbol = symbols.find((item: any) => item.symbolName === pair || item.name === pair || item.symbol === pair);
    const symbolId = symbol?.symbolId ?? pair;
    const digits = Number(symbol?.digits ?? 5);

    const result = await client.raw.market.getTrendbars({
      symbolId,
      period: getPeriod(interval),
      count: 100
    });

    const bars = Array.isArray(result) ? result : result?.trendbars || [];
    if (!bars.length) return null;

    const fetchedCandles = bars
      .map((bar: any) => decodeTrendbar(bar, digits))
      .filter((bar): bar is Candle => Boolean(bar));

    if (interval === '4h' && fetchedCandles.length > 0) {
        htfCache[pair] = { data: fetchedCandles, timestamp: Date.now() };
    }

    return fetchedCandles;
  } catch (error: any) {
    if (!error?.message?.includes('terminated')) {
      console.error(`Live market feed error (${pair}):`, error.message || error);
    }
    return null;
  }
}

export async function fetchCandlesForTimeframe(pair: string, timeframe: string): Promise<Candle[] | null> {
  const normalized = timeframe.toUpperCase();
  const directIntervals: Record<string, '1min' | '5min' | '15min' | '1h' | '4h'> = {
    '1M': '1min', '5M': '5min', '15M': '15min', '1H': '1h', '4H': '4h',
  };
  if (directIntervals[normalized]) return fetchCandles(pair, directIntervals[normalized]);

  const periods: Record<string, TrendbarPeriod> = {
    '3M': TrendbarPeriod.M3,
    '30M': TrendbarPeriod.M30,
    '1D': TrendbarPeriod.D1,
    '1W': TrendbarPeriod.W1,
  };
  if (normalized === '2H') {
    const hourly = await fetchCandles(pair, '1h');
    if (!hourly) return null;
    const grouped = new Map<number, Candle[]>();
    for (const candle of hourly) {
      const hour = new Date(candle.timestamp).getUTCHours();
      const bucket = Math.floor(hour / 2) * 2;
      const key = Date.UTC(new Date(candle.timestamp).getUTCFullYear(), new Date(candle.timestamp).getUTCMonth(), new Date(candle.timestamp).getUTCDate(), bucket);
      grouped.set(key, [...(grouped.get(key) || []), candle]);
    }
    return [...grouped.entries()].sort((a, b) => a[0] - b[0]).map(([time, candles]) => ({
      timestamp: new Date(time).toISOString(),
      open: candles[0].open,
      high: Math.max(...candles.map(candle => candle.high)),
      low: Math.min(...candles.map(candle => candle.low)),
      close: candles[candles.length - 1].close,
    }));
  }
  const period = periods[normalized];
  if (!period) return null;

  try {
    const client = await getClient();
    if (!symbolsCache) symbolsCache = await client.getSymbols();
    const symbol = symbolsCache.find((item: any) => item.symbolName === pair || item.name === pair || item.symbol === pair);
    if (!symbol) return null;
    const response = await client.raw.market.getTrendbars({ symbolId: symbol.symbolId, period, count: 100 });
    const bars = Array.isArray(response) ? response : response?.trendbars || [];
    return bars.map((bar: any) => decodeTrendbar(bar, Number(symbol.digits ?? 5))).filter((bar: Candle | null): bar is Candle => Boolean(bar));
  } catch (error: any) {
    if (!error?.message?.includes('terminated')) console.error(`[MarketFeed] ${pair} ${normalized} error:`, error.message || error);
    return null;
  }
}

/**
 * Fetch large historical dataset with pagination.
 * Fetches up to `count` candles by walking backwards in time in chunks of 1000.
 */
export async function fetchHistoricalCandles(
  pair: string,
  interval: '5min' | '15min' | '1h' | '4h',
  count: number
): Promise<Candle[] | null> {
  try {
    const client = await getClient();
    const symbols = await client.getSymbols();
    const symbol = symbols.find((item: any) => item.symbolName === pair || item.name === pair || item.symbol === pair);
    if (!symbol) {
      console.warn(`[Historical] Symbol not found: ${pair}`);
      return null;
    }

    const symbolId = symbol.symbolId;
    const digits = Number(symbol.digits ?? 5);
    const period = getPeriod(interval);
    const allCandles: Candle[] = [];
    const CHUNK = 1000;
    let remaining = count;
    let toTimestamp: number | undefined = undefined;
    let iteration = 0;

    while (remaining > 0) {
      iteration++;
      const batchSize = Math.min(remaining, CHUNK);
      const params: any = { symbolId, period, count: batchSize };
      if (toTimestamp !== undefined) params.toTimestamp = toTimestamp;

      console.log(`[Historical] ${pair} ${interval} - Iteration ${iteration}: Requesting ${batchSize} bars, toTimestamp=${toTimestamp || 'undefined'}, remaining=${remaining}`);

      const result = await client.raw.market.getTrendbars(params);
      const bars = Array.isArray(result) ? result : result?.trendbars || [];

      console.log(`[Historical] ${pair} ${interval} - Iteration ${iteration}: Received ${bars.length} bars`);

      if (!bars.length) {
        console.log(`[Historical] ${pair} ${interval} - Iteration ${iteration}: No bars returned, stopping`);
        break;
      }

      const decoded = bars
        .map((bar: any) => decodeTrendbar(bar, digits))
        .filter((bar): bar is Candle => Boolean(bar));

      console.log(`[Historical] ${pair} ${interval} - Iteration ${iteration}: Decoded ${decoded.length} candles`);

      if (decoded.length > 0) {
        const oldestBar = decoded[0];
        const newestBar = decoded[decoded.length - 1];
        console.log(`[Historical] ${pair} ${interval} - Iteration ${iteration}: Range ${oldestBar.timestamp} to ${newestBar.timestamp}`);
      }

      // Prepend to build array in chronological order (oldest first)
      allCandles.unshift(...decoded);

      console.log(`[Historical] ${pair} ${interval} - Iteration ${iteration}: Total candles so far: ${allCandles.length}`);

      // If we got significantly fewer bars than requested, we've reached the end
      // cTrader sometimes returns count-1 (e.g., 999 when requesting 1000), so only stop if it's much less
      if (bars.length < batchSize - 50) {
        console.log(`[Historical] ${pair} ${interval} - Iteration ${iteration}: Received ${bars.length} << ${batchSize} requested, reached end of data`);
        break;
      }

      // Get the OLDEST timestamp (first element in decoded array after unshift prepends)
      // After unshift, decoded[0] is the oldest bar we just received
      const oldestBar = decoded[0];
      if (!oldestBar?.timestamp) {
        console.log(`[Historical] ${pair} ${interval} - Iteration ${iteration}: No valid timestamp on oldest bar, stopping`);
        break;
      }
      
      // Set toTimestamp to fetch data BEFORE this oldest bar
      toTimestamp = new Date(oldestBar.timestamp).getTime() / (60 * 1000);
      console.log(`[Historical] ${pair} ${interval} - Iteration ${iteration}: Next toTimestamp=${toTimestamp} (${new Date(toTimestamp * 60000).toISOString()})`);

      remaining -= decoded.length;

      await new Promise(r => setTimeout(r, 150));
    }

    console.log(`[Historical] ${pair} ${interval} - Final: ${allCandles.length} total candles across ${iteration} iterations`);
    return allCandles;
  } catch (error: any) {
    if (!error?.message?.includes('terminated')) {
      console.error(`[Historical] Error fetching ${pair} (${interval}):`, error.message || error);
    }
    return null;
  }
}
