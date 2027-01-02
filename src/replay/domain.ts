import { DEFAULT_BOTTOM_EMA_SELL, type BottomEmaSellSettings } from './lib/bottomEmaSell';
import type { IndicatorInstance } from './lib/indicators';
import { DEFAULT_CHART_APPEARANCE, type ChartAppearance } from './lib/chartAppearance';

export const REPLAY_SYMBOLS = ['XAUUSD', 'EURUSD', 'GBPUSD', 'USDJPY', 'USDCHF', 'USDCAD', 'AUDUSD', 'NZDUSD', 'EURGBP', 'EURJPY', 'GBPJPY'] as const;
export type ReplaySymbol = (typeof REPLAY_SYMBOLS)[number];

export const TIMEFRAMES = ['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1', 'W1', 'MN'] as const;

export type Timeframe = (typeof TIMEFRAMES)[number];
export type Side = 'buy' | 'sell';
export type TradeStatus = 'open' | 'pending' | 'closed';
export type PendingKind = 'limit' | 'stop';

export type Candle = {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  spread?: number;
};

export type DataSet = {
  candles: Candle[];
  name: string;
  timeframe: Timeframe;
  pricePrecision: number;
  rowsSkipped: number;
  duplicateRows: number;
  otherSymbolRows: number;
  gapCount: number;
};

export type PriceLevel = { id: string; price: number; label: string; color: string };
export type DrawingPoint = { time: number; price: number };
export type DrawingLineStyle = 'solid' | 'dashed' | 'dotted';
export type DrawingHandle = 'start' | 'end' | 'third' | 'target' | 'width';
export type ChartDrawing = {
  id: string;
  type: 'horizontal' | 'vertical' | 'trend' | 'ray' | 'extended' | 'zone' | 'channel' | 'fib' | 'fibExtension' | 'label' | 'text' | 'long' | 'short' | 'brush' | 'measure';
  start: DrawingPoint;
  end: DrawingPoint;
  third?: DrawingPoint;
  path?: DrawingPoint[];
  label?: string;
  target?: number;
  color?: string;
  lineWidth?: 1 | 2 | 3 | 4;
  lineStyle?: DrawingLineStyle;
  timeframe?: Timeframe;
  timeframeOnly?: boolean;
  hidden?: boolean;
  locked?: boolean;
};

export type Trade = {
  id: string;
  side: Side;
  status: TradeStatus;
  orderKind: 'market' | PendingKind;
  openedAt: number;
  entryPrice: number;
  orderPrice?: number;
  stopLoss?: number;
  initialRisk?: number;
  takeProfit?: number;
  contractSize: number;
  lots: number;
  remainingLots: number;
  realizedPnl: number;
  closedAt?: number;
  exitPrice?: number;
  pnl?: number;
  trailingDistance?: number;
};

export type ChartPaneSettings = {
  chartAppearance?: ChartAppearance;
  timeframe: Timeframe;
  indicators: IndicatorInstance[];
  drawings: ChartDrawing[];
  levels: PriceLevel[];
  showEma: boolean;
  showVwap: boolean;
  showBottomEmaSell: boolean;
  bottomEmaSell: BottomEmaSellSettings;
};

export type Settings = {
  chartAppearance?: ChartAppearance;
  chartLayout: string;
  chartPanes: ChartPaneSettings[];
  indicators: IndicatorInstance[];
  timeframe: Timeframe;
  cursor: number;
  pricePrecision: number;
  speed: number;
  playing: boolean;
  balance: number;
  lots: number;
  contractSize: number;
  trailingDistance: number;
  stopLoss: string;
  takeProfit: string;
  pendingPrice: string;
  pendingKind: PendingKind;
  orderKind: 'market' | PendingKind;
  spread: number;
  slippage: number;
  showEma: boolean;
  showVwap: boolean;
  showBottomEmaSell: boolean;
  bottomEmaSell: BottomEmaSellSettings;
  levels: PriceLevel[];
  drawings: ChartDrawing[];
};

export const DEFAULT_SETTINGS: Settings = {
  chartAppearance: { ...DEFAULT_CHART_APPEARANCE },
  chartLayout: '1-grid',
  chartPanes: [],
  indicators: [],
  timeframe: 'M1',
  cursor: 0,
  pricePrecision: 2,
  speed: 1,
  playing: false,
  balance: 10_000,
  lots: 0.1,
  contractSize: 100,
  trailingDistance: 2,
  stopLoss: '',
  takeProfit: '',
  pendingPrice: '',
  pendingKind: 'limit',
  orderKind: 'market',
  spread: 0.2,
  slippage: 0.1,
  showEma: false,
  showVwap: false,
  showBottomEmaSell: false,
  bottomEmaSell: DEFAULT_BOTTOM_EMA_SELL,
  levels: [],
  drawings: [],
};

export const TIMEFRAME_SECONDS: Record<Exclude<Timeframe, 'MN'>, number> = {
  M1: 60,
  M5: 300,
  M15: 900,
  M30: 1800,
  H1: 3600,
  H4: 14400,
  D1: 86400,
  W1: 604800,
};

export function timeframeSeconds(timeframe: Timeframe): number {
  return timeframe === 'MN' ? 2_629_746 : TIMEFRAME_SECONDS[timeframe];
}

function bucketTime(time: number, timeframe: Timeframe): number {
  const date = new Date(time * 1000);
  if (timeframe === 'MN') return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1) / 1000;
  if (timeframe === 'W1') {
    const day = (date.getUTCDay() + 6) % 7;
    return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() - day) / 1000;
  }
  if (timeframe === 'D1') return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) / 1000;
  const seconds = TIMEFRAME_SECONDS[timeframe];
  return Math.floor(time / seconds) * seconds;
}

export function aggregateCandles(candles: Candle[], timeframe: Timeframe): Candle[] {
  const output: Candle[] = [];
  for (const candle of candles) {
    const time = bucketTime(candle.time, timeframe);
    const previous = output[output.length - 1];
    if (previous?.time === time) {
      previous.high = Math.max(previous.high, candle.high);
      previous.low = Math.min(previous.low, candle.low);
      previous.close = candle.close;
      previous.volume += candle.volume;
    } else {
      output.push({ ...candle, time });
    }
  }
  return output;
}

export function inferTimeframe(candles: Candle[]): Timeframe {
  if (candles.length < 2) return 'M1';
  const gaps = candles.slice(1).map((candle, index) => candle.time - candles[index].time).filter(value => value > 0).sort((a, b) => a - b);
  const median = gaps.length ? gaps[Math.floor(gaps.length / 2)] : 60;
  return TIMEFRAMES.reduce((best, frame) => {
    return Math.abs(Math.log(timeframeSeconds(frame) / median)) < Math.abs(Math.log(timeframeSeconds(best) / median)) ? frame : best;
  }, 'M1');
}

export function floatingPnl(trade: Trade, price: number, spread: number, slippage: number, contractSize = 100): number {
  if (trade.status !== 'open' || trade.remainingLots <= 0) return 0;
  const direction = trade.side === 'buy' ? 1 : -1;
  const closePrice = price - direction * (spread / 2 + slippage);
  return trade.realizedPnl + (closePrice - trade.entryPrice) * direction * trade.remainingLots * contractSize;
}

export function entryFill(price: number, side: Side, spread: number, slippage: number): number {
  return price + (side === 'buy' ? 1 : -1) * (spread / 2 + slippage);
}

export function exitFill(price: number, side: Side, spread: number, slippage: number): number {
  return price - (side === 'buy' ? 1 : -1) * (spread / 2 + slippage);
}

export function formatPrice(value: number, precision = 2): string {
  return value.toLocaleString('en-US', { minimumFractionDigits: precision, maximumFractionDigits: precision });
}

export function formatMoney(value: number, digits = 2): string {
  return `${value < 0 ? '-' : ''}$${Math.abs(value).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}
