import { createHmac, timingSafeEqual } from 'node:crypto';
import type { SignalOrderType } from '../src/lib/signalOrderType.js';

function usableAnalysisProofSecret(value: unknown): string | null {
  const secret = String(value || '').replace(/^['"]|['"]$/g, '').trim();
  return secret.length >= 32 ? secret : null;
}

function analysisProofSecret(): string | null {
  return usableAnalysisProofSecret(process.env.SUPABASE_SERVICE_ROLE_KEY);
}

export function createAnalysisProof(evidence: ScreenshotEvidence, userId: string, secret = analysisProofSecret()): string | null {
  const usableSecret = usableAnalysisProofSecret(secret);
  if (!usableSecret || !userId || decideScreenshotStrategy(evidence).planStatus !== 'APPROVED') return null;
  return createHmac('sha256', usableSecret).update(JSON.stringify([userId, evidence])).digest('hex');
}

export function verifyAnalysisProof(evidence: ScreenshotEvidence, userId: string, proof: unknown, secret = analysisProofSecret()): boolean {
  if (!secret || typeof proof !== 'string' || !/^[0-9a-f]{64}$/.test(proof)) return false;
  const expected = createAnalysisProof(evidence, userId, secret);
  return expected !== null && timingSafeEqual(Buffer.from(proof, 'hex'), Buffer.from(expected, 'hex'));
}

export type ScreenshotChartEvidence = {
  timeframe?: unknown;
  swingHighs?: unknown;
  swingLows?: unknown;
  recentCandleRanges?: unknown;
  priceAction?: unknown;
};

export type ScreenshotEvidence = {
  instrument?: unknown;
  price?: unknown;
  charts?: unknown;
};

export type ScreenshotDecision = {
  instrument: string;
  timeframe: string;
  trend: string;
  marketStructure: string;
  support: string;
  resistance: string;
  trade: 'BUY' | 'SELL' | 'WAIT';
  status: 'PLANNED' | 'DIRECTIONAL_ONLY' | 'WAITING';
  planStatus: 'CANDIDATE' | 'APPROVED' | null;
  orderType: SignalOrderType | null;
  entryType: string;
  triggerPrice: string;
  entry: string;
  screenshotMarketPrice: string;
  stopLoss: string;
  tp1: string;
  tp2: string;
  tp3: string;
  riskReward: string;
  tp2RiskReward?: string;
  tp3RiskReward?: string;
  confidence: number;
  reasoning: string;
  warnings: string;
  tfStatus: 'ALIGNED' | 'CONFLICT' | 'SINGLE';
  tfNote: string;
  waitRule: string;
  limitExpiryTimeframe: string;
};

type Bias = 'BULLISH' | 'BEARISH' | 'RANGE';
type PriceAction = { pullback: string; retestLevel: number | null; rejection: string; stabilization: string; momentum: string; latestCandle: string; uncertainty: string };
type Chart = { timeframe: string; minutes: number | null; highs: number[]; lows: number[]; ranges: number[]; bias: Bias; priceAction: PriceAction };

function readPriceAction(value: unknown): PriceAction {
  const input = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  const label = (key: string) => typeof input[key] === 'string' ? String(input[key]).toUpperCase() : 'UNKNOWN';
  const retest = typeof input.retestLevel === 'number' && Number.isFinite(input.retestLevel) && input.retestLevel > 0 ? input.retestLevel : null;
  return { pullback: label('pullback'), retestLevel: retest, rejection: label('rejection'), stabilization: label('stabilization'), momentum: label('momentum'), latestCandle: label('latestCandle'), uncertainty: typeof input.uncertainty === 'string' ? input.uncertainty : '' };
}

const numberList = (value: unknown): number[] =>
  (Array.isArray(value) ? value : []).map(Number).filter((value) => Number.isFinite(value) && value > 0);

function normalizedInstrument(value: unknown): string {
  const raw = String(value ?? '').trim().toUpperCase();
  if (/GOLD|XAU/.test(raw)) return 'XAUUSD';
  if (/SILVER|XAG/.test(raw)) return 'XAGUSD';
  return raw.replace(/[^A-Z0-9]/g, '').slice(0, 16) || 'UNKNOWN';
}

function normalizedTimeframe(value: unknown): { label: string; minutes: number | null } {
  const raw = String(value ?? '').toUpperCase().replace(/\s+/g, '');
  let match = raw.match(/^(?:M)?(\d+)(?:M|MIN|MINUTE|MINUTES)?$/);
  if (match) {
    const minutes = Number(match[1]);
    return minutes > 0 ? { label: `${minutes}M`, minutes } : { label: '', minutes: null };
  }
  match = raw.match(/^(?:H(\d+)|(\d+)H)$/);
  if (match) {
    const minutes = Number(match[1] || match[2]) * 60;
    return { label: `${minutes / 60}H`, minutes };
  }
  match = raw.match(/^(?:D(\d*)|(\d+)D)$/);
  if (match) {
    const days = Number(match[1] || match[2] || 1);
    return { label: `${days}D`, minutes: days * 1440 };
  }
  match = raw.match(/^(?:W(\d*)|(\d+)W)$/);
  if (match) {
    const weeks = Number(match[1] || match[2] || 1);
    return { label: `${weeks}W`, minutes: weeks * 10080 };
  }
  return { label: '', minutes: null };
}

function biasFromSwings(highs: number[], lows: number[]): Bias {
  if (highs.length < 2 || lows.length < 2) return 'RANGE';
  const highChange = highs[highs.length - 1] - highs[highs.length - 2];
  const lowChange = lows[lows.length - 1] - lows[lows.length - 2];
  if (highChange > 0 && lowChange > 0) return 'BULLISH';
  if (highChange < 0 && lowChange < 0) return 'BEARISH';
  if (lowChange > 0 && highChange >= 0) return 'BULLISH';
  if (highChange < 0 && lowChange <= 0) return 'BEARISH';
  return 'RANGE';
}

function broaderBiasFromSwings(highs: number[], lows: number[]): Bias {
  const changes = (values: number[]) => {
    const recent = values.slice(-7);
    return recent.slice(1).map((value, index) => Math.sign(value - recent[index])).filter((change) => change !== 0);
  };
  const highChanges = changes(highs);
  const lowChanges = changes(lows);
  if (highChanges.length < 3 || lowChanges.length < 3) return 'RANGE';
  const dominant = (values: number[]) => {
    const upward = values.filter((change) => change > 0).length;
    if (upward / values.length >= 2 / 3) return 1;
    if ((values.length - upward) / values.length >= 2 / 3) return -1;
    return 0;
  };
  if (dominant(highChanges) * dominant(lowChanges) === -1) return 'RANGE';
  const allChanges = [...highChanges, ...lowChanges];
  const upward = allChanges.filter((change) => change > 0).length;
  const downward = allChanges.length - upward;
  if (upward / allChanges.length >= 2 / 3) return 'BULLISH';
  if (downward / allChanges.length >= 2 / 3) return 'BEARISH';
  return 'RANGE';
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  if (!sorted.length) return 0;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function precisionFor(instrument: string, price: number): number {
  if (instrument.includes('JPY')) return 3;
  if (instrument.startsWith('XAU') || instrument.startsWith('XAG')) return 3;
  if (/BTC|ETH|SOL|LTC|XRP|ADA|DOGE|BNB/.test(instrument) || price >= 1000) return 2;
  if (/^[A-Z]{6}$/.test(instrument)) return 5;
  if (price >= 100) return 2;
  return 3;
}

function priceText(value: number | null, digits: number): string {
  return value !== null && Number.isFinite(value) && value > 0 ? value.toFixed(digits) : 'N/A';
}

function makeBase(instrument: string, price: number | null, timeframe: string): ScreenshotDecision {
  return {
    instrument,
    timeframe,
    trend: 'Range',
    marketStructure: 'The uploaded chart structure is not clear enough to describe.',
    support: 'N/A',
    resistance: 'N/A',
    trade: 'WAIT',
    status: 'WAITING',
    planStatus: null,
    orderType: null,
    entryType: 'WAITING',
    triggerPrice: '',
    entry: 'N/A',
    screenshotMarketPrice: price === null ? 'N/A' : price.toFixed(precisionFor(instrument, price)),
    stopLoss: 'N/A',
    tp1: 'N/A',
    tp2: 'N/A',
    tp3: 'N/A',
    riskReward: 'N/A',
    confidence: 0,
    reasoning: 'The screenshots do not show enough readable swing structure to choose a direction.',
    warnings: 'No execution levels were created because the visible evidence is insufficient.',
    tfStatus: 'SINGLE',
    tfNote: '',
    waitRule: 'STRUCTURE_UNCLEAR',
    limitExpiryTimeframe: '',
  };
}

export function decideScreenshotStrategy(evidence: ScreenshotEvidence): ScreenshotDecision {
  const instrument = normalizedInstrument(evidence.instrument);
  const parsedPrice = Number(evidence.price);
  const price = Number.isFinite(parsedPrice) && parsedPrice > 0 ? parsedPrice : null;
  const rawCharts = Array.isArray(evidence.charts) ? evidence.charts as ScreenshotChartEvidence[] : [];
  const charts: Chart[] = rawCharts.slice(0, 2).map((chart) => {
    const tf = normalizedTimeframe(chart.timeframe);
    const highs = [...new Set(numberList(chart.swingHighs))];
    const lows = [...new Set(numberList(chart.swingLows))];
    const recentBias = biasFromSwings(highs, lows);
    const bias = tf.minutes === 60 && recentBias === 'RANGE' ? broaderBiasFromSwings(highs, lows) : recentBias;
    return {
      timeframe: tf.label || 'Unclear',
      minutes: tf.minutes,
      highs,
      lows,
      ranges: numberList(chart.recentCandleRanges),
      bias,
      priceAction: readPriceAction(chart.priceAction),
    };
  });
  const ordered = [...charts].sort((left, right) => (right.minutes ?? -1) - (left.minutes ?? -1));
  const higher = charts.find((chart) => chart.minutes === 60) ?? ordered[0];
  const lower = charts.find((chart) => chart.minutes === 15) ?? ordered[ordered.length - 1];
  const timeframe = charts.map((chart) => chart.timeframe).filter((label) => label !== 'Unclear').join('/') || 'Unclear';
  const base = makeBase(instrument, price, timeframe);

  if (!charts.length) return base;
  const allHighs = Array.from(new Set(charts.flatMap((chart) => chart.highs)));
  const allLows = Array.from(new Set(charts.flatMap((chart) => chart.lows)));
  const visibleSupport = price === null ? [] : allLows.filter((level) => level < price).sort((a, b) => b - a);
  const visibleResistance = price === null ? [] : allHighs.filter((level) => level > price).sort((a, b) => a - b);
  const digits = precisionFor(instrument, price ?? 1);
  const support = visibleSupport[0] ?? null;
  const resistance = visibleResistance[0] ?? null;
  const structureNote = charts.map((chart) => {
    const highPattern = chart.highs.length >= 2 ? chart.highs.at(-1)! > chart.highs.at(-2)! ? 'HH' : chart.highs.at(-1)! < chart.highs.at(-2)! ? 'LH' : 'EQH' : '?H';
    const lowPattern = chart.lows.length >= 2 ? chart.lows.at(-1)! > chart.lows.at(-2)! ? 'HL' : chart.lows.at(-1)! < chart.lows.at(-2)! ? 'LL' : 'EQL' : '?L';
    const broader = chart.minutes === 60 && chart.bias !== 'RANGE' && biasFromSwings(chart.highs, chart.lows) === 'RANGE'
      ? `; broader ${chart.bias.toLowerCase()}` : '';
    return `${chart.timeframe}: ${highPattern} + ${lowPattern}${broader}`;
  }).join('; ');
  const directionalChart = higher?.bias !== 'RANGE' ? higher : lower?.bias !== 'RANGE' ? lower : null;
  if (!directionalChart) {
    base.support = support === null ? 'N/A' : support.toFixed(digits);
    base.resistance = resistance === null ? 'N/A' : resistance.toFixed(digits);
    base.marketStructure = structureNote;
    return base;
  }

  const direction: 'BUY' | 'SELL' = directionalChart.bias === 'BULLISH' ? 'BUY' : 'SELL';
  const biasWord = direction === 'BUY' ? 'Bullish' : 'Bearish';
  const higherBias = higher?.bias ?? 'RANGE';
  const lowerBias = lower?.bias ?? 'RANGE';
  const twoDistinctTimeframes = charts.length === 2 && charts[0].minutes !== null && charts[1].minutes !== null && charts[0].minutes !== charts[1].minutes;
  const aligned = twoDistinctTimeframes && higherBias !== 'RANGE' && higherBias === lowerBias;
  const conflict = twoDistinctTimeframes && (higherBias === 'RANGE' || lowerBias === 'RANGE' || higherBias !== lowerBias);
  const tfStatus: ScreenshotDecision['tfStatus'] = aligned ? 'ALIGNED' : conflict ? 'CONFLICT' : 'SINGLE';
  const tfNote = twoDistinctTimeframes
    ? `${higher.timeframe} is ${higherBias.toLowerCase()}, ${lower.timeframe} is ${lowerBias.toLowerCase()}.`
    : '';
  const contextWarning = higherBias === 'RANGE'
    ? 'H1 structure is mixed; M15 provides the provisional direction, so setup strength is reduced.'
    : conflict
      ? 'H1 and M15 structures differ; evaluate the H1 direction using M15 pullback evidence.'
      : '';
  const result: ScreenshotDecision = {
    ...base,
    trend: biasWord,
    marketStructure: structureNote,
    support: support === null ? 'N/A' : support.toFixed(digits),
    resistance: resistance === null ? 'N/A' : resistance.toFixed(digits),
    trade: direction,
    status: 'DIRECTIONAL_ONLY',
    entryType: 'DIRECTIONAL ONLY',
    confidence: conflict ? 16 : aligned ? 30 : 22,
    reasoning: `${directionalChart.timeframe} swing structure is ${directionalChart.bias.toLowerCase()}; the directional bias is ${direction}. ${tfNote}`.trim(),
    warnings: contextWarning,
    tfStatus,
    tfNote,
  };

  if (instrument === 'UNKNOWN') {
    result.waitRule = 'INSTRUMENT_UNREADABLE';
    result.confidence = 0;
    result.warnings = 'The instrument could not be identified reliably.';
    return result;
  }
  const validTimeframes = charts.length === 2 && charts.filter((chart) => chart.minutes === 60).length === 1 && charts.filter((chart) => chart.minutes === 15).length === 1;
  if (!validTimeframes) {
    result.waitRule = 'H1_M15_REQUIRED';
    result.confidence = Math.min(result.confidence, 15);
    result.warnings = 'Both readable H1 and M15 screenshots are needed to approve a setup.';
    result.reasoning = `${result.reasoning} Setup not approved.`;
    return result;
  }
  if (price === null) {
    result.confidence = Math.min(result.confidence, 12);
    result.waitRule = 'PRICE_UNREADABLE';
    result.warnings = `${result.warnings} The screenshot price is unreadable, so entry, stop, and targets are unavailable.`.trim();
    result.reasoning = `${result.reasoning} Direction only; no execution price could be verified.`;
    return result;
  }

  const lowerChart = lower ?? directionalChart;
  const typicalRange = median(lowerChart.ranges);
  if (!(typicalRange > 0)) {
    result.confidence = Math.min(result.confidence, 15);
    result.waitRule = 'CANDLE_RANGE_UNREADABLE';
    result.warnings = `${result.warnings} Recent candle ranges are unreadable, so a buffered stop cannot be calculated.`.trim();
    result.reasoning = `${result.reasoning} Direction only; no execution plan was created.`;
    return result;
  }

  const action = lowerChart.priceAction;
  const directionWord = direction === 'BUY' ? 'BULLISH' : 'BEARISH';
  const expectedPullback = direction === 'BUY' ? 'DOWN' : 'UP';
  const oppositeWord = direction === 'BUY' ? 'BEARISH' : 'BULLISH';
  const confirmations = [action.rejection, action.stabilization, action.momentum];
  const supportiveCount = confirmations.filter((value) => value === directionWord).length;
  const opposingCount = confirmations.filter((value) => value === oppositeWord).length;
  const relevantSwings = direction === 'BUY' ? lowerChart.lows : lowerChart.highs;
  const candidateEntry = action.retestLevel;
  const validRetest = candidateEntry !== null && relevantSwings.some((level) => level.toFixed(digits) === candidateEntry.toFixed(digits))
    && (direction === 'BUY' ? candidateEntry < price : candidateEntry > price);
  const limitType: SignalOrderType = direction === 'BUY' ? 'BUY LIMIT' : 'SELL LIMIT';
  const immediateStructure = relevantSwings
    .filter((level) => direction === 'BUY' ? level < price : level > price)
    .sort((first, second) => direction === 'BUY' ? second - first : first - second)[0];
  if (validRetest && candidateEntry !== null) {
    result.planStatus = 'CANDIDATE';
    result.orderType = limitType;
    result.entryType = limitType;
    result.entry = candidateEntry.toFixed(digits);
  }
  const pullbackVisible = action.pullback === expectedPullback;
  const supported = pullbackVisible && supportiveCount > 0 && supportiveCount > opposingCount;
  const immediateConfirmed = supported && action.latestCandle === 'CLOSED' && immediateStructure !== undefined
    && Math.abs(price - immediateStructure) <= typicalRange * 0.25;
  const pendingSupported = supported && validRetest && candidateEntry !== null;
  if (!immediateConfirmed && !pendingSupported) {
    result.confidence = Math.min(result.confidence, 24);
    result.waitRule = supported ? 'PULLBACK_LEVEL_UNAVAILABLE' : 'PULLBACK_EVIDENCE_UNCLEAR';
    result.warnings = `${contextWarning} ${supported ? 'No reliable immediate entry or structural pullback entry was identified on the M15 chart.' : 'The pullback or continuation evidence is not clear enough to approve an order.'}`.trim();
    if (!validRetest) return result;
  }

  const attempts = [
    ...(immediateConfirmed ? [{ entry: price, structure: immediateStructure, entryType: `IMMEDIATE ${direction}`, orderType: direction }] : []),
    ...(validRetest ? [{ entry: candidateEntry as number, structure: candidateEntry as number, entryType: limitType, orderType: limitType }] : []),
  ];
  const stopDirection = direction === 'BUY' ? -1 : 1;
  const averageRange = lowerChart.ranges.reduce((sum, range) => sum + range / lowerChart.ranges.length, 0);
  const scale = 10 ** digits;
  const toTicks = (value: number) => Math.round(Number(value.toFixed(digits)) * scale);
  const minimumRiskTicks = Math.max(1.5 * averageRange, instrument === 'XAUUSD' ? 7 : 0) * scale;
  const floorTicks = Math.ceil(minimumRiskTicks - Number.EPSILON * minimumRiskTicks * 4);
  for (const attempt of attempts) {
    const entryTicks = toTicks(attempt.entry);
    const structureStopTicks = toTicks(attempt.structure + stopDirection * typicalRange);
    const widened = (structureStopTicks - entryTicks) * stopDirection < floorTicks;
    const stopTicks = widened ? entryTicks + stopDirection * floorTicks : structureStopTicks;
    const stopWarning = widened ? 'Stop was widened to the minimum safe distance.' : '';
    if (!Number.isSafeInteger(stopTicks) || stopTicks <= 0 || (stopTicks - entryTicks) * stopDirection <= 0) {
      result.confidence = Math.min(result.confidence, 25);
      result.waitRule = 'INVALID_STOP';
      result.warnings = `${contextWarning} No valid stop price is available at the required distance.`.trim();
      continue;
    }
    const targetCandidates = direction === 'BUY'
      ? allHighs.filter((level) => level > attempt.entry).sort((a, b) => a - b)
      : allLows.filter((level) => level < attempt.entry).sort((a, b) => b - a);
    const targets = targetCandidates.slice(0, 3);
    const target = targets[0];
    const riskTicks = Math.abs(entryTicks - stopTicks);
    const targetRatio = (level: number) => (toTicks(level) - entryTicks) * -stopDirection / riskTicks;
    const formatRatio = (ratio: number) => `1:${ratio.toFixed(2)}`;
    const rr = target === undefined ? 0 : targetRatio(target);
    result.entryType = attempt.entryType;
    result.orderType = attempt.orderType;
    result.planStatus = attempt.orderType === limitType ? 'CANDIDATE' : null;
    result.limitExpiryTimeframe = lowerChart.timeframe;
    result.entry = (entryTicks / scale).toFixed(digits);
    result.stopLoss = (stopTicks / scale).toFixed(digits);
    result.tp1 = target === undefined ? 'N/A' : target.toFixed(digits);
    result.tp2 = targets[1] === undefined ? 'N/A' : targets[1].toFixed(digits);
    result.tp3 = targets[2] === undefined ? 'N/A' : targets[2].toFixed(digits);
    result.riskReward = target === undefined ? 'N/A' : formatRatio(rr);
    result.tp2RiskReward = targets[1] === undefined ? undefined : formatRatio(targetRatio(targets[1]));
    result.tp3RiskReward = targets[2] === undefined ? undefined : formatRatio(targetRatio(targets[2]));
    if (attempt.orderType === limitType && !pendingSupported) {
      const targetWarning = target === undefined ? 'No visible target is available.' : rr < 1.5 ? 'The nearest visible target provides less than 1.5R.' : '';
      result.warnings = `${result.warnings} ${stopWarning} ${targetWarning} Levels are tentative; do not publish or execute.`.replace(/\s+/g, ' ').trim();
      return result;
    }
    if (target === undefined || rr < 1.5) {
      result.confidence = Math.min(result.confidence, 25);
      result.waitRule = target === undefined ? 'NO_VISIBLE_TARGET' : 'TARGET_RR_BELOW_1_5';
      result.warnings = `${contextWarning} ${stopWarning} Directional bias only: the nearest visible target does not provide 1.5R from a stop beyond the pullback swing. Do not publish or execute this plan.`.trim();
      result.reasoning = `${directionalChart.timeframe} swing structure is ${directionalChart.bias.toLowerCase()}; the displayed structure levels are tentative and not approved.`;
      continue;
    }

    result.status = 'PLANNED';
    result.planStatus = 'APPROVED';
    result.waitRule = 'NONE';
    const evidenceCount = supportiveCount - opposingCount;
    result.confidence = Math.min(contextWarning ? 55 : 80, 35 + evidenceCount * 5 + (rr >= 2 ? 15 : 10) + (action.latestCandle === 'CLOSED' ? 5 : 0));
    result.reasoning = `${directionalChart.timeframe} ${directionalChart.bias.toLowerCase()} swing structure. ${attempt.orderType === limitType ? (direction === 'BUY' ? 'The plan buys a pullback to visible support' : 'The plan sells a bounce to visible resistance') : (direction === 'BUY' ? 'The plan buys near the visible current price' : 'The plan sells near the visible current price')}; the stop is beyond a visible swing and TP1 is the nearest visible opposing level. ${contextWarning}`.trim();
    result.warnings = `${contextWarning} ${stopWarning}`.trim();
    return result;
  }
  return result;
}
