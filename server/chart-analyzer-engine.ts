import { evaluateScreenshotSetups, type SetupChartEvidence, type ScreenshotSetupCandidate, validatedRecentCandleRanges } from './chart-analyzer-setups.js';

export interface ChartAnalyzerResult {
  [key: string]: any;
}

type Direction = 'BUY' | 'SELL';
type CandidateCheck = { candidate: ScreenshotSetupCandidate; result?: Record<string, unknown>; rejection?: string };

function priceValue(value: unknown): number | null {
  const parsed = typeof value === 'number' ? value : Number(String(value ?? '').replace(/,/g, '').trim());
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function positiveValues(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  return value.map(priceValue).filter((item): item is number => item !== null);
}

export function normalizeChartTimeframe(value: unknown): string | null {
  const label = String(value || '').toUpperCase().trim().replace(/[\s_-]+/g, '');
  if (label === 'D') return '1D';
  if (label === 'W') return '1W';
  const prefixAlias = label.match(/^(M|H|D|W|MO)(\d+)$/);
  if (prefixAlias) return `${prefixAlias[2]}${prefixAlias[1]}`;
  const suffix = label.match(/^(\d+)(MO|M|MIN(?:UTE)?S?|H|HR|HRS|D|DAYS?|W|WK|WEEKS?)$/);
  if (suffix) {
    const unit = suffix[2].startsWith('MIN') ? 'M'
      : ['H', 'HR', 'HRS'].includes(suffix[2]) ? 'H'
        : ['D', 'DAY', 'DAYS'].includes(suffix[2]) ? 'D'
          : ['W', 'WK', 'WEEK', 'WEEKS'].includes(suffix[2]) ? 'W'
            : suffix[2] === 'MO' ? 'MO' : 'M';
    return `${Number(suffix[1])}${unit}`;
  }
  if (/^\d+$/.test(label)) return Number(label) === 60 ? '1H' : `${Number(label)}M`;
  return null;
}

function timeframeMinutes(value: unknown): number | null {
  const label = normalizeChartTimeframe(value);
  if (!label) return null;
  const minute = label.match(/^(\d+)M$/);
  if (minute) return Number(minute[1]);
  const hour = label.match(/^(\d+)H$/);
  if (hour) return Number(hour[1]) * 60;
  const day = label.match(/^(\d+)D$/);
  if (day) return Number(day[1]) * 1440;
  const week = label.match(/^(\d+)W$/);
  if (week) return Number(week[1]) * 10080;
  const month = label.match(/^(\d+)MO$/);
  if (month) return Number(month[1]) * 43200;
  return null;
}

function symbolPrecision(value: unknown): number {
  const symbol = String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (symbol.includes('JPY')) return 3;
  if (symbol.includes('XAU') || symbol.includes('XAG') || symbol.includes('GOLD') || symbol.includes('SILVER')) return 2;
  return 5;
}

function formatPrice(value: number, precision: number): string {
  return value.toFixed(precision);
}

function visibleBounds(chart: SetupChartEvidence): { low: number; high: number } | null {
  if (!chart.visiblePriceRange || typeof chart.visiblePriceRange !== 'object') return null;
  const range = chart.visiblePriceRange as { low?: unknown; high?: unknown };
  const low = priceValue(range.low);
  const high = priceValue(range.high);
  return low !== null && high !== null && low <= high ? { low, high } : null;
}

function visibleLevels(charts: SetupChartEvidence[], field: 'swingHighs' | 'swingLows'): number[] {
  return charts.flatMap((chart) => {
    const bounds = visibleBounds(chart);
    if (!bounds) return [];
    return positiveValues(chart[field]).filter((level) => level >= bounds.low && level <= bounds.high);
  });
}

function structureDirection(chart: SetupChartEvidence): Direction | null {
  const bounds = visibleBounds(chart);
  if (!bounds) return null;
  const highs = positiveValues(chart.swingHighs).filter((level) => level >= bounds.low && level <= bounds.high);
  const lows = positiveValues(chart.swingLows).filter((level) => level >= bounds.low && level <= bounds.high);
  if (highs.length < 2 || lows.length < 2) return null;
  if (highs.at(-1)! > highs.at(-2)! && lows.at(-1)! > lows.at(-2)!) return 'BUY';
  if (highs.at(-1)! < highs.at(-2)! && lows.at(-1)! < lows.at(-2)!) return 'SELL';
  return null;
}

function averageEntryRange(chart: SetupChartEvidence): number | null {
  const ranges = validatedRecentCandleRanges(chart).slice(-20);
  if (ranges.length < 4) return null;
  const baseline = ranges.slice(0, -3);
  const average = baseline.reduce((sum, range) => sum + range, 0) / baseline.length;
  return Number.isFinite(average) && average > 0 ? average : null;
}

function hasRecentSpike(chart: SetupChartEvidence, averageRange: number): boolean {
  return validatedRecentCandleRanges(chart).slice(-3).some((range) => range > averageRange * 3);
}

function candidateRank(candidate: ScreenshotSetupCandidate, context: Direction | null): number {
  const rank: Record<ScreenshotSetupCandidate['type'], number> = {
    pullback: 9,
    trend_continuation: 8,
    breakout_retest: 8,
    market_structure_shift: 8,
    support_resistance_rejection: 7,
    liquidity_sweep: 7,
    reversal: 7,
    momentum: 6,
  };
  return rank[candidate.type] + (candidate.direction === context ? 2 : 0);
}

function waitRuleForReason(reason: string, timeframeConflict: boolean): string {
  if (timeframeConflict) return 'TIMEFRAME_CONFLICT';
  if (/same timeframe/i.test(reason)) return 'SAME_TIMEFRAME';
  if (/timeframe label.*could not be read/i.test(reason)) return 'TIMEFRAME_UNREADABLE';
  if (/visible timeframe label or corresponding chart details/i.test(reason)) return 'CHART_EVIDENCE_MISSING';
  if (/entry-chart candle ranges are not readable/i.test(reason)) return 'CANDLE_RANGE_MISSING';
  if (/spike|3x|volatility/i.test(reason)) return 'VOLATILITY_SPIKE';
  if (/stop distance|structural stop distance/i.test(reason)) return 'STOP_DISTANCE_INVALID';
  if (/no visible swing target|no .*target/i.test(reason)) return 'VISIBLE_TARGET_MISSING';
  if (/reward.to.risk|below 1r/i.test(reason)) return 'RISK_REWARD_TOO_LOW';
  if (/no visible swing supports|no structural stop/i.test(reason)) return 'STRUCTURAL_STOP_MISSING';
  if (/right-axis price is unreadable/i.test(reason)) return 'PRICE_UNREADABLE';
  if (/price bounds|price is unreadable/i.test(reason)) return 'PRICE_OR_BOUNDS_UNREADABLE';
  if (/validated ohlc|entry candles are not readable/i.test(reason)) return 'CANDLE_EVIDENCE_MISSING';
  if (/do not confirm|not confirmed|no .*confirmed|not show .*evidence/i.test(reason)) return 'SETUP_NOT_CONFIRMED';
  return 'NO_VALID_SETUP';
}

export function getChartAnalyzerWaitRule(result: ChartAnalyzerResult): string {
  if (String(result.trade || '').toUpperCase() !== 'WAIT') return 'NONE';
  const reason = String(result.waitReason || result.reasoning || '');
  const timeframeConflict = String(result.tfStatus || '').toUpperCase() === 'CONFLICT'
    || /timeframes? (?:disagree|conflict)|structures? disagree/i.test(reason);
  return waitRuleForReason(reason, timeframeConflict);
}

function setWait(result: ChartAnalyzerResult, reason: string, score = 10): ChartAnalyzerResult {
  const plainReason = String(reason || 'The screenshots do not show a verifiable setup yet.')
    .replace(/\bnull\b/gi, 'unavailable')
    .replace(/\s+/g, ' ')
    .trim();
  result.trade = 'WAIT';
  result.status = 'WAITING';
  result.entryType = 'WAITING';
  result.limitPlanValidated = false;
  result.stopLoss = 'N/A';
  result.tp1 = 'N/A';
  result.tp2 = 'N/A';
  result.tp3 = 'N/A';
  result.riskReward = 'N/A';
  result.confidence = Math.max(0, Math.min(30, Math.round(score)));
  result.waitReason = plainReason;
  result.confidenceBreakdown = { result: 'WAIT', score: result.confidence, basis: 'setup evidence did not pass validation' };
  result.reasoning = plainReason;
  result.warnings = plainReason;
  return result;
}

function assessCandidate(
  candidate: ScreenshotSetupCandidate,
  entryChart: SetupChartEvidence,
  screenshotPrice: number,
  precision: number,
  averageRange: number,
  targetHighs: number[],
  targetLows: number[],
  spike: boolean,
): CandidateCheck {
  const label = candidate.type.replace(/_/g, ' ');
  if (spike) return { candidate, rejection: `${label}: recent entry candle range exceeds 3x its baseline; wait for volatility to settle.` };
  const tick = 10 ** -precision;
  const bounds = visibleBounds(entryChart);
  if (!bounds) return { candidate, rejection: `${label}: visible entry-chart price bounds are unreadable.` };
  const stopField = candidate.direction === 'BUY' ? 'swingLows' : 'swingHighs';
  const stopStructures = positiveValues(entryChart[stopField])
    .filter((level) => level >= bounds.low && level <= bounds.high)
    .filter((level) => candidate.direction === 'BUY' ? level < screenshotPrice : level > screenshotPrice)
    .sort((left, right) => candidate.direction === 'BUY' ? right - left : left - right);
  const swing = stopStructures[0];
  if (swing === undefined) return { candidate, rejection: `${label}: no visible swing supports a structural stop.` };
  let structuralStopReference = swing;
  if (['support_resistance_rejection', 'liquidity_sweep', 'reversal'].includes(candidate.type)
    && Array.isArray(entryChart.recentCandles)) {
    const lastCandle = entryChart.recentCandles.at(-1);
    if (lastCandle && typeof lastCandle === 'object') {
      const wick = priceValue((lastCandle as Record<string, unknown>)[candidate.direction === 'BUY' ? 'low' : 'high']);
      if (wick !== null) structuralStopReference = candidate.direction === 'BUY'
        ? Math.min(structuralStopReference, wick)
        : Math.max(structuralStopReference, wick);
    }
  }
  const buffer = Math.max(tick, averageRange * 0.1);
  const rawStop = candidate.direction === 'BUY' ? structuralStopReference - buffer : structuralStopReference + buffer;
  const stop = Number((candidate.direction === 'BUY'
    ? Math.floor(rawStop / tick) * tick
    : Math.ceil(rawStop / tick) * tick).toFixed(precision));
  const risk = Math.abs(screenshotPrice - stop);
  const stopRangeMultiple = risk / averageRange;
  if (!(risk > 0) || stopRangeMultiple < 0.5 || stopRangeMultiple > 4) {
    return { candidate, rejection: `${label}: structural stop distance is outside 0.5x–4x the average entry candle range.` };
  }
  const targetLevels = (candidate.direction === 'BUY' ? targetHighs : targetLows)
    .filter((level) => candidate.direction === 'BUY' ? level > screenshotPrice : level < screenshotPrice)
    .sort((left, right) => candidate.direction === 'BUY' ? left - right : right - left);
  const target1 = targetLevels[0];
  if (target1 === undefined) return { candidate, rejection: `${label}: no visible swing target exists beyond entry.` };
  const validOrder = candidate.direction === 'BUY'
    ? stop < screenshotPrice && screenshotPrice < target1
    : target1 < screenshotPrice && screenshotPrice < stop;
  if (!validOrder) return { candidate, rejection: `${label}: visible entry, stop, and target do not have valid price order.` };
  const rewardRisk = Math.abs(target1 - screenshotPrice) / risk;
  if (rewardRisk < 1) return { candidate, rejection: `${label}: visible TP1 reward-to-risk is ${rewardRisk.toFixed(2)}R, below 1R.` };
  const targets = [target1, targetLevels[1], targetLevels[2]].map((level) => level === undefined ? '' : formatPrice(level, precision));
  return {
    candidate,
    result: {
      stop: formatPrice(stop, precision),
      targets,
      rewardRisk,
      stopRangeMultiple,
    },
  };
}

export function applyChartAnalyzerEngine(
  source: ChartAnalyzerResult,
  imageTimeframes: Array<string | null>,
): ChartAnalyzerResult {
  const result: ChartAnalyzerResult = { ...source, limitPlanValidated: false };
  const rawCharts = Array.isArray(result.charts) ? result.charts as SetupChartEvidence[] : [];
  const normalizedTimeframes = imageTimeframes.map(normalizeChartTimeframe);
  const screenshotPrice = priceValue(result.screenshotMarketPrice);
  const precision = symbolPrecision(result.instrument);

  if (screenshotPrice === null) {
    result.screenshotMarketPrice = 'N/A';
    result.entry = 'N/A';
    result.support = 'N/A';
    result.resistance = 'N/A';
    return setWait(result, 'The right-axis price is unreadable, so no entry can be verified.', 0);
  }

  result.screenshotMarketPrice = formatPrice(screenshotPrice, precision);
  result.entry = result.screenshotMarketPrice;
  const allHighs = [...new Set(visibleLevels(rawCharts, 'swingHighs'))].sort((left, right) => left - right);
  const allLows = [...new Set(visibleLevels(rawCharts, 'swingLows'))].sort((left, right) => left - right);
  const support = allLows.filter((level) => level < screenshotPrice).at(-1);
  const resistance = allHighs.find((level) => level > screenshotPrice);
  result.support = support === undefined ? 'N/A' : formatPrice(support, precision);
  result.resistance = resistance === undefined ? 'N/A' : formatPrice(resistance, precision);

  if (!rawCharts.length || rawCharts.length !== imageTimeframes.length || rawCharts.length > 2
    || normalizedTimeframes.some((timeframe) => timeframe === null)) {
    return setWait(result, 'The visible timeframe label or corresponding chart details could not be verified.', 5);
  }
  const charts = rawCharts.map((chart, index) => ({ ...chart, timeframe: normalizedTimeframes[index] as string }));
  const durations = charts.map((chart) => timeframeMinutes(chart.timeframe));
  if (durations.some((duration) => duration === null)) {
    return setWait(result, 'The visible timeframe label could not be read.', 5);
  }
  if (charts.length === 2 && durations[0] === durations[1]) {
    return setWait(result, 'Both screenshots show the same timeframe; provide a higher and an entry timeframe.', 5);
  }

  const orderedCharts = charts.length === 2
    ? [...charts].sort((left, right) => (timeframeMinutes(right.timeframe) || 0) - (timeframeMinutes(left.timeframe) || 0))
    : charts;
  const higherChart = orderedCharts[0];
  const entryChart = orderedCharts.at(-1)!;
  result.timeframe = orderedCharts.map((chart) => String(chart.timeframe)).join('/');
  const higherBias = structureDirection(higherChart);
  const entryBias = structureDirection(entryChart);
  result.trend = higherBias === 'BUY' ? 'Bullish' : higherBias === 'SELL' ? 'Bearish' : 'Range';
  result.marketStructure = higherBias === 'BUY' ? 'HH + HL' : higherBias === 'SELL' ? 'LH + LL' : 'Mixed / Unclear';
  const timeframesAgree = higherBias !== null && entryBias !== null && higherBias === entryBias;
  result.tfStatus = orderedCharts.length === 1 ? 'SINGLE'
    : higherBias === null || entryBias === null ? 'SINGLE'
      : timeframesAgree ? 'ALIGNED' : 'CONFLICT';
  result.tfNote = orderedCharts.length === 1 ? '' : result.tfStatus === 'SINGLE'
    ? 'The screenshot structures are not both clear enough to compare.'
    : timeframesAgree ? `${higherChart.timeframe} and ${entryChart.timeframe} structures agree.`
      : `${higherChart.timeframe} and ${entryChart.timeframe} structures disagree.`;

  const evaluation = evaluateScreenshotSetups(orderedCharts, screenshotPrice);
  const contextBias = higherBias || entryBias;
  const eligibleCandidates = evaluation.candidates.filter((candidate) => {
    if (candidate.requiresTimeframeAgreement && orderedCharts.length > 1 && !timeframesAgree) return false;
    if ((candidate.type === 'trend_continuation' || candidate.type === 'pullback') && contextBias !== candidate.direction) return false;
    return true;
  }).sort((left, right) => candidateRank(right, contextBias) - candidateRank(left, contextBias));

  const averageRange = averageEntryRange(entryChart);
  if (averageRange === null) {
    return setWait(result, 'Recent entry-chart candle ranges are not readable enough to validate a structural stop.', 7);
  }
  const spike = hasRecentSpike(entryChart, averageRange);
  const candidateChecks = eligibleCandidates.map((candidate) => assessCandidate(
    candidate,
    entryChart,
    screenshotPrice,
    precision,
    averageRange,
    allHighs,
    allLows,
    spike,
  ));
  const passingCheck = candidateChecks.find((check) => check.result);
  if (!passingCheck || !passingCheck.result) {
    const familyRejections = [
      ...candidateChecks.map((check) => check.rejection),
      ...evaluation.rejections.slice(0, Math.max(0, 7 - candidateChecks.length)).map((rejection) => `${rejection.type.replace(/_/g, ' ')}: ${rejection.reason}`),
    ].filter((reason): reason is string => Boolean(reason));
    const uniqueReasons = [...new Set(familyRejections)];
    const reason = orderedCharts.length > 1 && higherBias && entryBias && higherBias !== entryBias
      ? `${higherChart.timeframe} structure is ${higherBias === 'BUY' ? 'bullish' : 'bearish'} while ${entryChart.timeframe} is ${entryBias === 'BUY' ? 'rising' : 'falling'}. ${uniqueReasons.join(' ')}`
      : uniqueReasons.join(' ') || 'No independent setup family is confirmed by visible chart evidence.';
    result.strategyDiagnostics = {
      candidateChecks: candidateChecks.map((check) => ({
        type: check.candidate.type,
        direction: check.candidate.direction,
        rejection: check.rejection,
      })),
      familyRejections: evaluation.rejections.map((rejection) => ({ type: rejection.type, reason: rejection.reason })),
    };
    const waitScore = Math.max(0, Math.min(30, 30 - evaluation.rejections.length * 2 - candidateChecks.length * 5));
    return setWait(result, reason, waitScore);
  }

  const candidate = passingCheck.candidate;
  const checked = passingCheck.result;
  const direction = candidate.direction;
  const rewardRisk = Number(checked.rewardRisk);
  const targets = checked.targets as string[];
  const contextualAgreement = contextBias === direction;
  const sameDirectionCount = eligibleCandidates.filter((item) => item.direction === direction).length;
  const timeframeScore = orderedCharts.length === 1 ? 8 : timeframesAgree && contextualAgreement ? 15 : 7;
  const setupScore = candidate.type === 'trend_continuation' || candidate.type === 'pullback' ? 16 : 14;
  const structureScore = contextualAgreement ? 14 : 6;
  const riskRewardScore = rewardRisk >= 1.5 ? 12 : 7;
  const executionScore = Number(checked.stopRangeMultiple) <= 2 ? 16 : 10;
  const confluenceScore = Math.min(7, Math.max(0, (sameDirectionCount - 1) * 3));
  const confidence = Math.min(80, timeframeScore + setupScore + structureScore + riskRewardScore + executionScore + confluenceScore);
  const setupName = candidate.type.replace(/_/g, ' ');
  const contextText = contextualAgreement
    ? `${higherChart.timeframe} swing structure supports ${direction}`
    : `${higherChart.timeframe} trend context is ${higherBias ? 'opposite' : 'unclear'}; this is a counter-context ${setupName}`;

  result.trade = direction;
  result.status = 'READY';
  result.entryType = direction === 'BUY' ? 'IMMEDIATE BUY' : 'IMMEDIATE SELL';
  result.entry = formatPrice(screenshotPrice, precision);
  result.screenshotMarketPrice = result.entry;
  result.stopLoss = String(checked.stop);
  result.tp1 = targets[0];
  result.tp2 = targets[1];
  result.tp3 = targets[2];
  result.riskReward = `1:${rewardRisk.toFixed(2)}`;
  result.confidence = confidence;
  result.setupType = setupName;
  result.waitReason = '';
  result.reasoning = `${setupName.charAt(0).toUpperCase()}${setupName.slice(1)} confirmed from visible chart evidence. ${contextText}. TP1 is the visible swing at ${targets[0]} (${rewardRisk.toFixed(2)}R).`;
  result.warnings = !contextualAgreement
    ? `Counter-context setup: ${higherChart.timeframe} structure does not confirm ${direction}.`
    : rewardRisk < 1.5 ? `Visible TP1 reward-to-risk is ${rewardRisk.toFixed(2)}R, below 1.5R.` : '';
  result.strategyDiagnostics = {
    selectedSetup: candidate.type,
    evaluatedSetupFamilies: evaluation.candidates.map((item) => item.type),
    rejectedSetupFamilies: evaluation.rejections.map((item) => ({ type: item.type, reason: item.reason })),
    confidenceBreakdown: { timeframeScore, setupScore, structureScore, riskRewardScore, executionScore, confluenceScore },
  };
  return result;
}
