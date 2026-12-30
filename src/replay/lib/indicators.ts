import type { Candle } from '../domain';
import { DEFAULT_BOTTOM_EMA_SELL, type BottomEmaSellSettings } from './bottomEmaSell';
import { DEFAULT_SESSION_RANGES, restoreSessionRanges, type SessionRangesSettings } from './sessionRanges';

export type IndicatorCategory = 'Trend' | 'Momentum' | 'Volatility' | 'Volume' | 'Custom';
export type IndicatorId = 'ema' | 'sma' | 'vwap' | 'bollinger' | 'rsi' | 'bottomEmaSell' | 'sessionRanges' | 'sessionTimeLines';
export type IndicatorParams = { length: number } | { anchor: 'session' | 'week' | 'month' } | { length: number; stdDev: number } | BottomEmaSellSettings | SessionRangesSettings;
export type IndicatorInstance = {
  id: IndicatorId;
  instanceId: string;
  params: IndicatorParams;
  color: string;
  visible: boolean;
};

export const INDICATOR_LIBRARY: { id: IndicatorId; name: string; shortName: string; category: IndicatorCategory; description: string }[] = [
  { id: 'ema', name: 'Exponential Moving Average', shortName: 'EMA', category: 'Trend', description: 'Weighted moving average of closing prices' },
  { id: 'sma', name: 'Simple Moving Average', shortName: 'SMA', category: 'Trend', description: 'Average closing price over a selected period' },
  { id: 'vwap', name: 'Volume Weighted Average Price', shortName: 'VWAP', category: 'Volume', description: 'Typical price weighted by imported volume' },
  { id: 'bollinger', name: 'Bollinger Bands', shortName: 'BB', category: 'Volatility', description: 'Moving average with standard deviation bands' },
  { id: 'rsi', name: 'Relative Strength Index', shortName: 'RSI', category: 'Momentum', description: 'Wilder momentum oscillator in a separate pane' },
  { id: 'bottomEmaSell', name: 'Bottom EMA Sell', shortName: 'BOTTOM SELL', category: 'Custom', description: 'Visual pivot, trend, and sell annotations' },
  { id: 'sessionRanges', name: 'Session Ranges (Asian / London / New York)', shortName: 'Session Ranges', category: 'Custom', description: 'New York time session ranges and daily / weekly levels' },
  { id: 'sessionTimeLines', name: 'Session Time Lines', shortName: 'Session Time Lines', category: 'Custom', description: 'Vertical Asian, London and New York session markers' },
];

export const DEFAULT_INDICATOR_COLORS: Record<IndicatorId, string> = {
  ema: '#d4aa59', sma: '#f28c45', vwap: '#52a8ff', bollinger: '#b58cff', rsi: '#3ddc6b', bottomEmaSell: '#2962ff', sessionRanges: '#438dff', sessionTimeLines: DEFAULT_SESSION_RANGES.sessionTimeColor,
};

const newInstanceId = (): string => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`;
const integer = (value: unknown, fallback: number, min = 2, max = 500) => Number.isFinite(value) ? Math.max(min, Math.min(max, Math.round(Number(value)))) : fallback;
const decimal = (value: unknown, fallback: number, min: number, max: number) => Number.isFinite(value) ? Math.max(min, Math.min(max, Number(value))) : fallback;

export function createIndicator(id: IndicatorId, instanceId = newInstanceId()): IndicatorInstance {
  let params: IndicatorParams;
  if (id === 'vwap') params = { anchor: 'session' };
  else if (id === 'bollinger') params = { length: 20, stdDev: 2 };
  else if (id === 'rsi') params = { length: 14 };
  else if (id === 'bottomEmaSell') params = { ...DEFAULT_BOTTOM_EMA_SELL };
  else if (id === 'sessionRanges' || id === 'sessionTimeLines') params = { ...DEFAULT_SESSION_RANGES };
  else params = { length: 20 };
  return { id, instanceId, params, color: DEFAULT_INDICATOR_COLORS[id], visible: true };
}

export function indicatorName(indicator: IndicatorInstance): string {
  const definition = INDICATOR_LIBRARY.find(item => item.id === indicator.id)!;
  if (indicator.id === 'vwap') return `VWAP · ${(indicator.params as { anchor: string }).anchor}`;
  if (indicator.id === 'bollinger') {
    const params = indicator.params as { length: number; stdDev: number };
    return `BB ${params.length} · ${params.stdDev}`;
  }
  if (indicator.id === 'bottomEmaSell' || indicator.id === 'sessionRanges' || indicator.id === 'sessionTimeLines') return definition.name;
  return `${definition.shortName} ${(indicator.params as { length: number }).length}`;
}

function normalizeIndicator(value: unknown, index: number): IndicatorInstance | null {
  if (!value || typeof value !== 'object') return null;
  const saved = value as Partial<IndicatorInstance>;
  if (!saved.id || !INDICATOR_LIBRARY.some(item => item.id === saved.id)) return null;
  const base = createIndicator(saved.id, typeof saved.instanceId === 'string' && saved.instanceId ? saved.instanceId : `saved-${saved.id}-${index}`);
  const params = saved.params && typeof saved.params === 'object' ? saved.params as Record<string, unknown> : {};
  if (saved.id === 'vwap') base.params = { anchor: ['session', 'week', 'month'].includes(String(params.anchor)) ? params.anchor as 'session' | 'week' | 'month' : 'session' };
  else if (saved.id === 'bollinger') base.params = { length: integer(params.length, 20), stdDev: decimal(params.stdDev, 2, 0.1, 10) };
  else if (saved.id === 'rsi') base.params = { length: integer(params.length, 14) };
  else if (saved.id === 'bottomEmaSell') base.params = { ...DEFAULT_BOTTOM_EMA_SELL, ...params } as BottomEmaSellSettings;
  else if (saved.id === 'sessionRanges' || saved.id === 'sessionTimeLines') base.params = restoreSessionRanges(params);
  else base.params = { length: integer(params.length, 20) };
  base.color = typeof saved.color === 'string' && /^#[0-9a-f]{6}$/i.test(saved.color) ? saved.color : base.color;
  base.visible = saved.visible !== false;
  return base;
}

export function restoreIndicators(saved: { indicators?: unknown; showEma?: boolean; showVwap?: boolean; showBottomEmaSell?: boolean; bottomEmaSell?: BottomEmaSellSettings }): IndicatorInstance[] {
  if (Array.isArray(saved.indicators)) return saved.indicators.map(normalizeIndicator).filter((item): item is IndicatorInstance => item !== null);
  const indicators: IndicatorInstance[] = [];
  if (saved.showEma) indicators.push(createIndicator('ema', 'legacy-ema'));
  if (saved.showVwap) indicators.push(createIndicator('vwap', 'legacy-vwap'));
  if (saved.showBottomEmaSell) indicators.push({ ...createIndicator('bottomEmaSell', 'legacy-bottom'), params: { ...DEFAULT_BOTTOM_EMA_SELL, ...saved.bottomEmaSell } });
  return indicators;
}

export type IndicatorPoint = { time: number; value: number | null };
export function calculateSma(candles: Candle[], length: number): IndicatorPoint[] {
  let sum = 0;
  return candles.map((candle, index) => {
    sum += candle.close;
    if (index >= length) sum -= candles[index - length].close;
    return { time: candle.time, value: index >= length - 1 ? sum / length : null };
  });
}

export function calculateEma(candles: Candle[], length: number): IndicatorPoint[] {
  const alpha = 2 / (length + 1);
  let average = 0;
  return candles.map((candle, index) => {
    average = index === 0 ? candle.close : candle.close * alpha + average * (1 - alpha);
    return { time: candle.time, value: average };
  });
}

function anchorStart(candle: Candle, anchor: 'session' | 'week' | 'month'): number {
  const date = new Date(candle.time * 1000);
  if (anchor === 'month') return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1) / 1000;
  if (anchor === 'week') return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() - (date.getUTCDay() + 6) % 7) / 1000;
  return Math.floor(candle.time / 86400) * 86400;
}

export function calculateVwap(candles: Candle[], anchor: 'session' | 'week' | 'month'): IndicatorPoint[] {
  let weighted = 0;
  let volume = 0;
  let currentAnchor = -1;
  return candles.flatMap(candle => {
    const nextAnchor = anchorStart(candle, anchor);
    if (nextAnchor !== currentAnchor) { currentAnchor = nextAnchor; weighted = 0; volume = 0; }
    if (candle.volume <= 0) return [];
    weighted += ((candle.high + candle.low + candle.close) / 3) * candle.volume;
    volume += candle.volume;
    return [{ time: candle.time, value: weighted / volume }];
  });
}

export function calculateBollinger(candles: Candle[], length: number, stdDev: number): { middle: IndicatorPoint[]; upper: IndicatorPoint[]; lower: IndicatorPoint[] } {
  let sum = 0;
  let squared = 0;
  const middle: IndicatorPoint[] = [];
  const upper: IndicatorPoint[] = [];
  const lower: IndicatorPoint[] = [];
  candles.forEach((candle, index) => {
    sum += candle.close;
    squared += candle.close ** 2;
    if (index >= length) { sum -= candles[index - length].close; squared -= candles[index - length].close ** 2; }
    if (index < length - 1) {
      middle.push({ time: candle.time, value: null });
      upper.push({ time: candle.time, value: null });
      lower.push({ time: candle.time, value: null });
      return;
    }
    const average = sum / length;
    const deviation = Math.sqrt(Math.max(0, squared / length - average ** 2));
    middle.push({ time: candle.time, value: average });
    upper.push({ time: candle.time, value: average + deviation * stdDev });
    lower.push({ time: candle.time, value: average - deviation * stdDev });
  });
  return { middle, upper, lower };
}

export function calculateRsi(candles: Candle[], length: number): IndicatorPoint[] {
  const result: IndicatorPoint[] = candles.map(candle => ({ time: candle.time, value: null }));
  if (candles.length <= length) return result;
  let gains = 0;
  let losses = 0;
  for (let index = 1; index <= length; index += 1) {
    const change = candles[index].close - candles[index - 1].close;
    gains += Math.max(0, change);
    losses += Math.max(0, -change);
  }
  let averageGain = gains / length;
  let averageLoss = losses / length;
  const point = (time: number): IndicatorPoint => ({ time, value: averageLoss === 0 ? (averageGain === 0 ? 50 : 100) : 100 - 100 / (1 + averageGain / averageLoss) });
  result[length] = point(candles[length].time);
  for (let index = length + 1; index < candles.length; index += 1) {
    const change = candles[index].close - candles[index - 1].close;
    averageGain = (averageGain * (length - 1) + Math.max(0, change)) / length;
    averageLoss = (averageLoss * (length - 1) + Math.max(0, -change)) / length;
    result[index] = point(candles[index].time);
  }
  return result;
}
