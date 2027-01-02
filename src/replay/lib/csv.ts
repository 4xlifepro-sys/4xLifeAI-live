import { inferTimeframe, REPLAY_SYMBOLS, type Candle, type DataSet, type ReplaySymbol, type Timeframe } from '../domain';

type ParsedCsv = { data: string[][]; errors: string[] };

function splitCsv(source: string): ParsedCsv {
  const rows: string[][] = [];
  const errors: string[] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const delimiter = (source.split(/\r?\n/, 1)[0].match(/\t/g)?.length ?? 0) > (source.split(/\r?\n/, 1)[0].match(/,/g)?.length ?? 0) ? '\t' : ',';
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (quoted) {
      if (character === '"' && source[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else if (character === '"') {
        quoted = false;
      } else {
        cell += character;
      }
    } else if (character === '"' && cell.length === 0) {
      quoted = true;
    } else if (character === delimiter) {
      row.push(cell.trim());
      cell = '';
    } else if (character === '\n' || character === '\r') {
      if (character === '\r' && source[index + 1] === '\n') index += 1;
      row.push(cell.trim());
      if (row.some(value => value !== '')) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += character;
    }
  }
  if (quoted) errors.push('The CSV contains an unclosed quoted field.');
  row.push(cell.trim());
  if (row.some(value => value !== '')) rows.push(row);
  return { data: rows, errors };
}

function normalizeHeader(header: string): string {
  return header.toLowerCase().replace(/[\s_\-./()<>]/g, '');
}

function headerIndex(headers: string[], aliases: string[]): number {
  return headers.findIndex(header => aliases.includes(normalizeHeader(header)));
}

function parseTimestamp(value: string): number | undefined {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const numeric = Number(trimmed);
    const seconds = numeric > 100_000_000_000 ? numeric / 1000 : numeric;
    return Number.isFinite(seconds) ? Math.floor(seconds) : undefined;
  }
  const dateFirst = trimmed.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  if (dateFirst) {
    return Date.UTC(Number(dateFirst[1]), Number(dateFirst[2]) - 1, Number(dateFirst[3]), Number(dateFirst[4] ?? 0), Number(dateFirst[5] ?? 0), Number(dateFirst[6] ?? 0)) / 1000;
  }
  const monthFirst = trimmed.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  if (monthFirst) {
    return Date.UTC(Number(monthFirst[3]), Number(monthFirst[1]) - 1, Number(monthFirst[2]), Number(monthFirst[4] ?? 0), Number(monthFirst[5] ?? 0), Number(monthFirst[6] ?? 0)) / 1000;
  }
  const isoLike = trimmed.includes('T') ? trimmed : trimmed.replace(' ', 'T');
  const normalized = /(?:Z|[+-]\d\d:?\d\d)$/i.test(isoLike) ? isoLike : `${isoLike}Z`;
  const milliseconds = Date.parse(normalized);
  return Number.isFinite(milliseconds) ? Math.floor(milliseconds / 1000) : undefined;
}

function finiteNumber(value: string): number | undefined {
  const normalized = value.replace(/\s/g, '').replace(/[$]/g, '');
  if (!normalized) return undefined;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export function parseGoldCsv(source: string, name: string, selectedSymbol: ReplaySymbol = 'XAUUSD', includeSpread = false): DataSet {
  const filenameSymbol = REPLAY_SYMBOLS.find(symbol => new RegExp(`^${symbol}(?:m)?(?:[_ .-]|$)`, 'i').test(name));
  if (filenameSymbol && filenameSymbol !== selectedSymbol) throw new Error(`This file is ${filenameSymbol}. Select ${filenameSymbol} before importing.`);
  const parsed = splitCsv(source.replace(/^\uFEFF/, ''));
  if (parsed.errors.length) throw new Error(parsed.errors.join(' '));
  if (parsed.data.length < 2) throw new Error('The CSV needs a header and at least one candle.');

  const headers = parsed.data[0];
  const timestampColumn = headerIndex(headers, ['timestamp', 'datetime', 'dateandtime', 'opentime']);
  const dateColumn = headerIndex(headers, ['date']);
  const clockColumn = headerIndex(headers, ['time']);
  const timeColumn = timestampColumn >= 0 ? timestampColumn : dateColumn >= 0 ? -1 : clockColumn;
  const symbolColumn = headerIndex(headers, ['symbol', 'ticker', 'instrument']);
  const openColumn = headerIndex(headers, ['open', 'o']);
  const highColumn = headerIndex(headers, ['high', 'h']);
  const lowColumn = headerIndex(headers, ['low', 'l']);
  const closeColumn = headerIndex(headers, ['close', 'c', 'last']);
  const volumeColumn = headerIndex(headers, ['tickvol', 'tickvolume', 'volume', 'vol']);
  const spreadColumn = headerIndex(headers, ['spread']);
  if (includeSpread && spreadColumn < 0) throw new Error('The CSV must contain a spread column.');
  if ([openColumn, highColumn, lowColumn, closeColumn].some(index => index < 0) || (timeColumn < 0 && dateColumn < 0)) {
    throw new Error('Required columns: Timestamp (or Date) and Open, High, Low, Close. Volume is optional.');
  }

  const candles: Candle[] = [];
  const seen = new Set<number>();
  let rowsSkipped = 0;
  let duplicateRows = 0;
  let otherSymbolRows = 0;
  let pricePrecision = 2;
  for (const row of parsed.data.slice(1)) {
    const timestamp = timeColumn >= 0 ? row[timeColumn] : `${row[dateColumn]} ${clockColumn >= 0 ? row[clockColumn] : ''}`;
    const time = parseTimestamp(timestamp);
    const open = finiteNumber(row[openColumn] ?? '');
    const high = finiteNumber(row[highColumn] ?? '');
    const low = finiteNumber(row[lowColumn] ?? '');
    const close = finiteNumber(row[closeColumn] ?? '');
    const priceCells = [row[openColumn], row[highColumn], row[lowColumn], row[closeColumn]];
    for (const value of priceCells) {
      const decimals = value?.toLowerCase().split('e')[0].split('.')[1]?.length ?? 0;
      pricePrecision = Math.min(6, Math.max(pricePrecision, decimals));
    }
    const volume = volumeColumn >= 0 ? finiteNumber(row[volumeColumn] ?? '') ?? 0 : 0;
    const spreadPoints = includeSpread ? finiteNumber(row[spreadColumn] ?? '') : undefined;
    const symbol = symbolColumn >= 0 ? (row[symbolColumn] ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '') : selectedSymbol;
    if (symbol !== selectedSymbol && symbol !== `${selectedSymbol}M`) {
      rowsSkipped += 1;
      otherSymbolRows += 1;
      continue;
    }
    if (!time || [open, high, low, close].some(value => value === undefined) || [open, high, low, close].some(value => value! <= 0) || volume < 0 || (includeSpread && (spreadPoints === undefined || spreadPoints < 0)) || high! < Math.max(open!, close!, low!) || low! > Math.min(open!, close!, high!)) {
      rowsSkipped += 1;
      continue;
    }
    if (seen.has(time)) {
      duplicateRows += 1;
      continue;
    }
    seen.add(time);
    candles.push({ time, open: open!, high: high!, low: low!, close: close!, volume, ...(includeSpread ? { spread: spreadPoints! / 1000 } : {}) });
  }

  candles.sort((first, second) => first.time - second.time);
  if (!candles.length) throw new Error('No valid candles were found for the selected symbol. Check the headers, timestamps, and OHLC values.');
  let gapCount = 0;
  const timeframe = inferTimeframe(candles);
  const expectedSeconds: Record<Exclude<Timeframe, 'MN'>, number> = { M1: 60, M5: 300, M15: 900, M30: 1800, H1: 3600, H4: 14400, D1: 86400, W1: 604800 };
  const expected = timeframe === 'MN' ? 2_629_746 : expectedSeconds[timeframe];
  for (let index = 1; index < candles.length; index += 1) {
    const difference = candles[index].time - candles[index - 1].time;
    if (difference > expected * 1.5 && difference < 3 * 86400) gapCount += Math.max(1, Math.round(difference / expected) - 1);
  }

  return { candles, name, timeframe, pricePrecision, rowsSkipped, duplicateRows, otherSymbolRows, gapCount };
}
