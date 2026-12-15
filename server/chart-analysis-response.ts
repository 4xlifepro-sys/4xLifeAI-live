import type { ScreenshotAnalysis } from './chart-evidence-schema.js';

export interface ChartAnalysisResponse {
  success: true;
  analysis: {
    trade: 'NO TRADE';
    instrument: string | null;
    timeframe: string | null;
    trend: null;
    marketStructure: string | null;
    support: null;
    resistance: null;
    entry: null;
    screenshotMarketPrice: null;
    stopLoss: null;
    tp1: null;
    tp2: null;
    tp3: null;
    riskReward: null;
    confidence: null;
    reasoning: string;
    warnings: string[];
    status: 'NO TRADE';
    evidence: ScreenshotAnalysis['evidence'];
  };
}

export function formatChartAnalysisResponse(result: ScreenshotAnalysis): ChartAnalysisResponse {
  const [first, second] = result.timeframes;
  const timeframe = first && second ? `${first}/${second}` : first || second;
  const structures = result.evidence.charts.map((chart) => chart.structure ? `Image ${chart.image}: ${chart.structure}` : null).filter(Boolean);
  return {
    success: true,
    analysis: {
      trade: 'NO TRADE',
      instrument: result.instrument,
      timeframe,
      trend: null,
      marketStructure: structures.length ? structures.join(' · ') : null,
      support: null,
      resistance: null,
      entry: null,
      screenshotMarketPrice: null,
      stopLoss: null,
      tp1: null,
      tp2: null,
      tp3: null,
      riskReward: null,
      confidence: null,
      reasoning: result.explanation,
      warnings: result.warnings,
      status: 'NO TRADE',
      evidence: result.evidence,
    },
  };
}
