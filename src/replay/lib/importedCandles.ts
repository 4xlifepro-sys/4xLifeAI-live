import type { DataSet, ReplaySymbol } from '../domain';
import { parseGoldCsv } from './csv';

const COLUMNS = ['datetime', 'open', 'high', 'low', 'close', 'volume', 'real_volume', 'spread'];
const MT5_COLUMNS = ['date', 'time', 'open', 'high', 'low', 'close', 'tickvol', 'vol', 'spread'];

export function importReplayM1Csv(source: string, name: string, symbol: ReplaySymbol): DataSet {
  const firstLine = source.replace(/^\uFEFF/, '').split(/\r?\n/, 1)[0];
  const delimiter = firstLine.includes('\t') ? '\t' : ',';
  const headers = firstLine.split(delimiter).map(header => header.trim().toLowerCase().replace(/[<>]/g, ''));
  const matches = (columns: string[]) => headers.length === columns.length && columns.every((column, index) => headers[index] === column);
  if (!matches(COLUMNS) && !matches(MT5_COLUMNS)) {
    throw new Error('CSV columns must be: datetime, open, high, low, close, volume, real_volume, spread; or an MT5 M1 export.');
  }
  let dataset: DataSet;
  try {
    dataset = parseGoldCsv(source, name, symbol, symbol === 'XAUUSD');
  } catch (error) {
    if (error instanceof TypeError) throw new Error('The CSV contains an incomplete row. Check the file and try again.');
    throw error;
  }
  if (dataset.rowsSkipped || dataset.duplicateRows) throw new Error(`CSV has ${dataset.rowsSkipped} invalid and ${dataset.duplicateRows} duplicate rows. Correct them before importing.`);
  if (dataset.candles.length < 2 || dataset.timeframe !== 'M1' || dataset.candles.some(candle => candle.time % 60 !== 0)) {
    throw new Error(`Import at least two minute-aligned ${symbol} M1 candles.`);
  }
  return { ...dataset, pricePrecision: symbol === 'XAUUSD' ? Math.max(3, dataset.pricePrecision) : dataset.pricePrecision };
}

export function importXauusdM1Csv(source: string, name: string): DataSet {
  return importReplayM1Csv(source, name, 'XAUUSD');
}
