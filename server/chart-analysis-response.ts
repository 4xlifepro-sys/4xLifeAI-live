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
  const reason = [
    'NO TRADE is the only result in this version. BUY and SELL are disabled, even when screenshot details are readable.',
    'The details below are text Gemini recognized; they do not confirm a setup. No entry, stop-loss, or targets are generated.',
    result.warnings.length > 0 ? 'Some screenshot details could not be verified.' : '',
  ].filter(Boolean).join(' ');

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
