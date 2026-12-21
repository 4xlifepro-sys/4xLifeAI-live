import { decideForSite, type Evidence } from './strategyDecision.js';

export type ChartReaderEvidence = Pick<Evidence, 'instrument' | 'price' | 'charts'>;

export function decideChartReaderEvidence(evidence: ChartReaderEvidence) {
  const decision = decideForSite(evidence);
  const entryType = decision.trade === 'WAIT'
    ? 'WAITING'
    : decision.entryType === 'LIMIT'
      ? `${decision.trade} LIMIT`
      : `IMMEDIATE ${decision.trade}`;

  return {
    ...decision,
    entryType,
    status: decision.trade === 'WAIT' ? 'WAITING' : 'PLANNED',
    limitPlanValidated: decision.trade !== 'WAIT' && decision.entryType === 'LIMIT',
  };
}
