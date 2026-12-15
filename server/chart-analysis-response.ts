import type { ScreenshotAnalysis } from './chart-evidence-schema.js';

export interface ChartAnalysisResponse {
  success: true;
  analysis: {
    decision: 'NO TRADE';
    reason: string;
    screenshots: [
      {
        image: 1;
        instrument: string | null;
        timeframe: string | null;
        visiblePrices: Array<{ value: number; source: 'CANDLE_CLOSE' | 'PRICE_MARKER' | 'OTHER_VISIBLE' }>;
      },
      {
        image: 2;
        instrument: string | null;
        timeframe: string | null;
        visiblePrices: Array<{ value: number; source: 'CANDLE_CLOSE' | 'PRICE_MARKER' | 'OTHER_VISIBLE' }>;
      },
    ];
  };
}

export function formatChartAnalysisResponse(result: ScreenshotAnalysis): ChartAnalysisResponse {
  const [first, second] = result.evidence.charts;
  const reason = result.warnings.length > 0
    ? 'Screenshot evidence is incomplete, unclear, conflicting, or could not be validated. No trade levels are available.'
    : 'BUY and SELL are disabled in this release. No trade levels are available.';

  return {
    success: true,
    analysis: {
      decision: 'NO TRADE',
      reason,
      screenshots: [
        {
          image: 1,
          instrument: first.instrument,
          timeframe: first.timeframe,
          visiblePrices: first.visiblePrices.flatMap(price =>
            price.value !== null && price.source !== 'UNKNOWN'
              ? [{ value: price.value, source: price.source }]
              : [],
          ),
        },
        {
          image: 2,
          instrument: second.instrument,
          timeframe: second.timeframe,
          visiblePrices: second.visiblePrices.flatMap(price =>
            price.value !== null && price.source !== 'UNKNOWN'
              ? [{ value: price.value, source: price.source }]
              : [],
          ),
        },
      ],
    },
  };
}
