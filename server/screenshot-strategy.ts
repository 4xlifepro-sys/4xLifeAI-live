import type { ScreenshotAnalysis, ScreenshotEvidence } from './chart-evidence-schema.js';

export function decideScreenshotTrade(evidence: ScreenshotEvidence): ScreenshotAnalysis {
  const evidenceIsIncomplete = evidence.validationIssues.length > 0;
  const explanation = evidenceIsIncomplete
    ? 'NO TRADE. Screenshot evidence is missing, unclear, contradictory, or failed validation. No trade levels were created.'
    : 'NO TRADE. The central screenshot strategy is intentionally locked to NO TRADE until BUY/SELL rules receive separate approval.';

  return {
    decision: 'NO TRADE',
    instrument: evidence.charts[0].instrument && evidence.charts[1].instrument
      && evidence.charts[0].instrument === evidence.charts[1].instrument
      ? evidence.charts[0].instrument
      : null,
    timeframes: [evidence.charts[0].timeframe, evidence.charts[1].timeframe],
    evidence,
    entry: null,
    stopLoss: null,
    targets: [],
    qualityScore: null,
    explanation,
    warnings: evidence.validationIssues,
  };
}
