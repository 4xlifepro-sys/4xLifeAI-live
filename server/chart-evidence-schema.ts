export const STRATEGY_VERSION = 'v0.1' as const;

export type TrendBias = 'bullish' | 'bearish' | 'range' | 'unclear';
export type SwingType = 'HIGH' | 'LOW';
export type KeyLevelType = 'SUPPORT' | 'RESISTANCE' | 'OTHER';
export type TradeDecision = 'BUY' | 'SELL' | 'NO_TRADE';
export type OrderType = 'market' | 'buy_limit' | 'sell_limit';
export type Confidence = 'low' | 'medium' | 'high';
export type ManagementStyle = 'A' | 'B' | 'C' | 'D';
export type LoggedOutcome = 'TP1_HIT' | 'TP2_HIT' | 'SL_HIT' | 'EXPIRED' | 'NEVER_TRIGGERED';

export interface KeyLevelEvidence {
  price: number;
  type: KeyLevelType;
  source: 'PRICE_AXIS' | 'OHLC_HEADER' | 'LAST_PRICE_MARKER' | 'CANDLE';
}

export interface SwingPointEvidence {
  price: number;
  type: SwingType;
  time: string | null;
}

export interface CandleEvidence {
  time: string | null;
  open: number;
  high: number;
  low: number;
  close: number;
  closed: boolean;
}

export interface ChartEvidence {
  image: 1 | 2;
  instrument: string | null;
  timeframe: string | null;
  chartTime: string | null;
  currentPrice: number | null;
  currentPriceSource: 'PRICE_AXIS' | 'LAST_PRICE_MARKER' | 'CANDLE' | null;
  visibleHigh: number | null;
  visibleLow: number | null;
  swingPoints: SwingPointEvidence[];
  keyLevels: KeyLevelEvidence[];
  candles: CandleEvidence[];
  brokenLevels: number[];
  extendedMove: boolean | null;
  averageCandleRange: number | null;
  recentCandleRanges: number[];
  lastCandleDirection: 'BULLISH' | 'BEARISH' | 'DOJI' | null;
}

export interface ScreenshotEvidence {
  charts: [ChartEvidence, ChartEvidence];
  validationIssues: string[];
  evidenceWarnings: string[];
  rawGeminiJson: unknown | null;
}

export interface TradeTarget {
  price: number;
  label: 'TP1' | 'TP2' | 'TP3';
  riskReward: number;
  distance: number;
  distanceUnit: string;
}

export interface ScreenshotAnalysis {
  strategyVersion: typeof STRATEGY_VERSION;
  symbol: string | null;
  bias1h: TrendBias;
  structure15m: string;
  decision: TradeDecision;
  orderType: OrderType | null;
  entry: number | null;
  stopLoss: number | null;
  stopDistance: number | null;
  distanceUnit: string | null;
  takeProfits: TradeTarget[];
  expiryCandles: number | null;
  invalidation: string | null;
  rationale: string[];
  confidence: Confidence | null;
  warnings: string[];
  screenshotTime: string | null;
  generatedAt: string;
  managementStyle: ManagementStyle;
  currentPrice: number | null;
  supportResistance: { support: number | null; resistance: number | null; supportSource: string | null; resistanceSource: string | null };
  whatWouldMakeThisATrade: string;
  reason: string;
}

export interface LoggedAnalysis {
  id: string;
  strategy_version: string;
  symbol: string | null;
  screenshot_time: string | null;
  generated_at: string;
  decision: TradeDecision;
  order_type: OrderType | null;
  entry: number | null;
  stop_loss: number | null;
  take_profits: TradeTarget[];
  expiry_candles: number | null;
  management_style: ManagementStyle;
  filled: boolean | null;
  outcome: LoggedOutcome | null;
  result_r: number | null;
}
