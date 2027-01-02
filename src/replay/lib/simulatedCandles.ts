import { aggregateCandles, type Candle, type DataSet, type Timeframe } from '../domain';

const MAX_CANDLES = 43_200;
const HEADER = 'datetime,open,high,low,close,volume,real_volume,spread';
const FILE_PATTERN = /^XAUUSD_SIMULATED_M1_(\d+)_(\d+)_(\d+)\.csv$/;

export type SimulationParameters = { start: number; count: number; seed: number };

export function simulatedFilename({ start, count, seed }: SimulationParameters): string {
  return `XAUUSD_SIMULATED_M1_${start}_${count}_${seed}.csv`;
}

export function simulationParameters(name: string): SimulationParameters | null {
  const match = FILE_PATTERN.exec(name);
  if (!match) return null;
  const [start, count, seed] = match.slice(1).map(Number);
  if (!Number.isSafeInteger(start) || start <= 0 || start % 60 !== 0 || !Number.isSafeInteger(count) || count < 2 || count > MAX_CANDLES || !Number.isSafeInteger(seed) || seed < 1 || seed > 0xffffffff || !Number.isFinite(new Date((start + count * 60) * 1000).getTime())) return null;
  return { start, count, seed };
}

export function generateSimulatedCandles({ start, count, seed }: SimulationParameters): Candle[] {
  if (!simulationParameters(simulatedFilename({ start, count, seed }))) throw new Error('Invalid simulated candle parameters.');
  let state = seed >>> 0;
  const random = () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 0x100000000;
  };
  const round = (value: number) => Math.round(value * 1000) / 1000;
  let price = 2500;
  return Array.from({ length: count }, (_, index) => {
    const open = price;
    const close = round(Math.max(1, open + (random() - 0.5) * 1.6));
    const high = round(Math.max(open, close) + random() * 0.35);
    const low = round(Math.max(0.001, Math.min(open, close) - random() * 0.35));
    price = close;
    return { time: start + index * 60, open, high, low, close, volume: Math.floor(random() * 231) + 20 };
  });
}

export function createSimulatedDataSet(parameters: SimulationParameters): DataSet {
  return { candles: generateSimulatedCandles(parameters), name: simulatedFilename(parameters), timeframe: 'M1', pricePrecision: 3, rowsSkipped: 0, duplicateRows: 0, otherSymbolRows: 0, gapCount: 0 };
}

export function defaultSimulation(): DataSet {
  const today = new Date();
  const end = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()) / 1000;
  return createSimulatedDataSet({ start: end - MAX_CANDLES * 60, count: MAX_CANDLES, seed: Math.floor(Math.random() * 0xffffffff) + 1 });
}

export function simulatedCandlesForTimeframe(candles: Candle[], timeframe: Timeframe): Candle[] {
  return timeframe === 'M1' ? candles : aggregateCandles(candles, timeframe);
}

export function exportSimulatedCsv(candles: Candle[]): string {
  return [HEADER, ...candles.map(candle => [new Date(candle.time * 1000).toISOString().replace('.000Z', 'Z'), candle.open.toFixed(3), candle.high.toFixed(3), candle.low.toFixed(3), candle.close.toFixed(3), candle.volume, 0, 0].join(','))].join('\r\n') + '\r\n';
}

export function importSimulatedCsv(source: string, name: string): DataSet {
  const parameters = simulationParameters(name);
  if (!parameters) throw new Error('Only original SIMULATED Replay CSV exports can be imported.');
  const dataset = createSimulatedDataSet(parameters);
  if (source.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\n?$/, '\n') !== exportSimulatedCsv(dataset.candles).replace(/\r\n/g, '\n')) throw new Error('This file does not match its independently generated SIMULATED data.');
  return dataset;
}
