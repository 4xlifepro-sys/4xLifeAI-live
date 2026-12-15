export type VisiblePriceSource = 'CANDLE_CLOSE' | 'PRICE_MARKER' | 'OTHER_VISIBLE' | 'UNKNOWN';

export interface VisiblePriceEvidence {
  value: number | null;
  source: VisiblePriceSource;
  visibleLabel: string | null;
}

export interface VisibleLevelEvidence {
  kind: string | null;
  value: number | null;
}

export interface ChartEvidence {
  image: 1 | 2;
  instrument: string | null;
  timeframe: string | null;
  visiblePrices: VisiblePriceEvidence[];
  structure: string | null;
  visibleLevels: VisibleLevelEvidence[];
  closedCandleEvidence: string | null;
  uncertainties: string[];
  conflicts: string[];
}

export interface ScreenshotEvidence {
  charts: [ChartEvidence, ChartEvidence];
  validationIssues: string[];
}

export interface ScreenshotAnalysis {
  decision: 'NO TRADE';
  instrument: string | null;
  timeframes: [string | null, string | null];
  evidence: ScreenshotEvidence;
  entry: null;
  stopLoss: null;
  targets: [];
  qualityScore: null;
  explanation: string;
  warnings: string[];
}
