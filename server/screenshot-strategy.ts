import type { ChartEvidence, Confidence, ManagementStyle, ScreenshotAnalysis, ScreenshotEvidence, TradeTarget, TrendBias } from './chart-evidence-schema.js';
import { STRATEGY_VERSION } from './chart-evidence-schema.js';

export const DEFAULT_MANAGEMENT_STYLE: ManagementStyle = 'A';
export const LIMIT_EXPIRY_CANDLES = 8;
const SPIKE_RANGE_MULTIPLIER = 3;
const MARKET_LEVEL_RANGE_FRACTION = 0.2;
const LIMIT_MAX_DISTANCE_RANGES = 4;
const MIN_STOP_RANGE_MULTIPLIER = 0.5;
const MAX_STOP_RANGE_MULTIPLIER = 4;

export function configuredManagementStyle(value = process.env.CHART_ANALYSIS_MANAGEMENT_STYLE): ManagementStyle {
  return value === 'B' || value === 'C' || value === 'D' ? value : DEFAULT_MANAGEMENT_STYLE;
}

function getChartByTimeframe(evidence: ScreenshotEvidence, timeframe: string): ChartEvidence | null {
  return evidence.charts.find(chart => chart.timeframe === timeframe) ?? null;
}

function orderedSwings(chart: ChartEvidence | null) {
  const swings = [...(chart?.swingPoints ?? [])].filter(point => Number.isFinite(point.price));
  if (swings.every(point => point.time && Number.isFinite(Date.parse(point.time)))) {
    return swings.sort((first, second) => Date.parse(first.time!) - Date.parse(second.time!));
  }
  return swings;
}

function deriveOneHourBias(chart: ChartEvidence | null): TrendBias {
  if (!chart) return 'unclear';
  const ordered = orderedSwings(chart);
  const highs = ordered.filter(point => point.type === 'HIGH');
  const lows = ordered.filter(point => point.type === 'LOW');
  if (highs.length < 2 || lows.length < 2) return 'unclear';
  const previousHigh = highs[highs.length - 2].price;
  const currentHigh = highs[highs.length - 1].price;
  const previousLow = lows[lows.length - 2].price;
  const currentLow = lows[lows.length - 1].price;
  const lowerHighs = currentHigh < previousHigh;
  const lowerLows = currentLow < previousLow;
  const higherHighs = currentHigh > previousHigh;
  const higherLows = currentLow > previousLow;
  const midpoint = chart.visibleHigh !== null && chart.visibleLow !== null
    ? (chart.visibleHigh + chart.visibleLow) / 2
    : null;
  const price = chart.currentPrice;
  const lowerHalf = price !== null && midpoint !== null && price <= midpoint;
  const upperHalf = price !== null && midpoint !== null && price >= midpoint;
  const lastDrop = previousHigh - currentLow;
  const bounceFromLow = price !== null ? price - currentLow : Number.POSITIVE_INFINITY;
  const lastRise = currentHigh - previousLow;
  const retracementFromHigh = price !== null ? currentHigh - price : Number.POSITIVE_INFINITY;
  const bearishBounceRemainsSmall = lastDrop > 0 && bounceFromLow >= 0 && bounceFromLow < lastDrop / 2;
  const bullishRetracementRemainsSmall = lastRise > 0 && retracementFromHigh >= 0 && retracementFromHigh < lastRise / 2;
  if ((lowerHighs && lowerLows) || (lowerHighs && (lowerHalf || bearishBounceRemainsSmall))) return 'bearish';
  if ((higherHighs && higherLows) || (higherLows && (upperHalf || bullishRetracementRemainsSmall))) return 'bullish';
  return 'range';
}

function derive15mStructure(chart: ChartEvidence | null): TrendBias | 'recovering' {
  const ordered = orderedSwings(chart);
  const highs = ordered.filter(point => point.type === 'HIGH');
  const lows = ordered.filter(point => point.type === 'LOW');
  if (highs.length < 2 || lows.length < 2) return 'unclear';
  const risingHighs = highs.at(-1)!.price > highs.at(-2)!.price;
  const risingLows = lows.at(-1)!.price > lows.at(-2)!.price;
  const fallingHighs = highs.at(-1)!.price < highs.at(-2)!.price;
  const fallingLows = lows.at(-1)!.price < lows.at(-2)!.price;
  const broaderLowerHighs = highs.length >= 3 && highs.at(-1)!.price < highs.at(-3)!.price;
  const broaderHigherLows = lows.length >= 3 && lows.at(-1)!.price > lows.at(-3)!.price;
  if (risingHighs && risingLows) return 'bullish';
  if (fallingHighs && fallingLows) return 'bearish';
  if ((fallingHighs && risingLows) || (broaderLowerHighs && broaderHigherLows)) return 'recovering';
  return 'range';
}

function candleRange(candle: { high: number; low: number }): number {
  return candle.high - candle.low;
}

function averageClosedCandleRange(chart: ChartEvidence | null): number | null {
  if (!chart) return null;
  if (chart.averageCandleRange !== null && chart.averageCandleRange > 0) return chart.averageCandleRange;
  const ranges = chart.candles.slice(-30).map(candleRange).filter(range => Number.isFinite(range) && range > 0);
  if (!ranges.length) return null;
  const average = ranges.reduce((sum, range) => sum + range, 0) / ranges.length;
  return Number.isFinite(average) && average > 0 ? average : null;
}

function hasRecentSpike(chart: ChartEvidence | null): boolean {
  if (!chart) return false;
  const average = averageClosedCandleRange(chart);
  if (average === null) return false;
  const recentRanges = chart.recentCandleRanges.length ? chart.recentCandleRanges : chart.candles.slice(-3).map(candleRange);
  return recentRanges.some(range => range > average * SPIKE_RANGE_MULTIPLIER);
}

function isStale(screenshotTakenJustNow: boolean): boolean {
  return !screenshotTakenJustNow;
}

function describe15m(chart: ChartEvidence | null, structure: TrendBias | 'recovering', spike: boolean): string {
  if (spike) return 'High volatility estimate in the last three visible 15M candles.';
  if (!chart) return '15M structure unavailable.';
  if (structure === 'recovering') return '15M recovering: visible swing lows are rising while swing highs remain lower.';
  if (structure === 'bullish') return '15M bullish: visible swing highs and lows are rising.';
  if (structure === 'bearish') return '15M falling: visible swing highs and lows are declining.';
  return chart.swingPoints.length >= 2 ? 'Visible 15M swings are mixed or ranging.' : '15M swings are approximate or incomplete.';
}

function nearestSupportResistance(chart: ChartEvidence | null, price: number | null): { support: number | null; resistance: number | null; supportSource: string | null; resistanceSource: string | null } {
  if (!chart) return { support: null, resistance: null, supportSource: null, resistanceSource: null };
  const levels = [
    ...chart.keyLevels.map(level => ({
      price: level.price,
      type: level.type,
      source: `${level.type === 'SUPPORT' ? 'visible support' : level.type === 'RESISTANCE' ? 'visible resistance' : 'visible level'} (${level.source})`,
    })),
    ...chart.swingPoints.map(point => ({
      price: point.price,
      type: point.type === 'HIGH' ? 'RESISTANCE' : 'SUPPORT',
      source: `15M swing ${point.type.toLowerCase()}`,
    })),
    ...chart.brokenLevels.map(level => ({ price: level, type: 'RESISTANCE', source: 'visible broken level' })),
  ];
  const sourcePriority = (source: string) => source.startsWith('15M swing') ? 0 : 1;
  const supports = levels.filter(level => level.type === 'SUPPORT' && (price === null || level.price < price)).sort((first, second) => second.price - first.price || sourcePriority(first.source) - sourcePriority(second.source));
  const resistances = levels.filter(level => level.type === 'RESISTANCE' && (price === null || level.price > price)).sort((first, second) => first.price - second.price || sourcePriority(first.source) - sourcePriority(second.source));
  const support = supports[0] ?? (chart.visibleLow !== null && (price === null || chart.visibleLow < price) ? { price: chart.visibleLow, source: 'visible chart low' } : null);
  const resistance = resistances[0] ?? (chart.visibleHigh !== null && (price === null || chart.visibleHigh > price) ? { price: chart.visibleHigh, source: 'visible chart high' } : null);
  return { support: support?.price ?? null, resistance: resistance?.price ?? null, supportSource: support?.source ?? null, resistanceSource: resistance?.source ?? null };
}

function commonResult(
  evidence: ScreenshotEvidence,
  reason: string,
  warnings: string[],
  bias: TrendBias,
  structure: string,
  symbol: string | null,
  managementStyle: ManagementStyle,
  now: Date,
  uploadedAt: Date,
): ScreenshotAnalysis {
  const chart15m = getChartByTimeframe(evidence, '15M');
  const screenshotTime = uploadedAt.toISOString();
  return {
    strategyVersion: STRATEGY_VERSION,
    symbol,
    bias1h: bias,
    structure15m: structure,
    decision: 'NO_TRADE',
    orderType: null,
    entry: null,
    stopLoss: null,
    stopDistance: null,
    distanceUnit: null,
    takeProfits: [],
    expiryCandles: null,
    invalidation: null,
    rationale: [...new Set([reason, ...warnings])],
    confidence: 'low',
    warnings: [...new Set(warnings)],
    screenshotTime,
    generatedAt: now.toISOString(),
    managementStyle,
    currentPrice: chart15m?.currentPrice ?? null,
    supportResistance: nearestSupportResistance(chart15m, chart15m?.currentPrice ?? null),
    whatWouldMakeThisATrade: reason.includes('context only')
      ? 'Upload a current chart and leave “Screenshot taken just now” checked.'
      : 'A readable 15M setup must confirm the 1H direction, with visible entry, stop, and TP1 at 1.5R or better.',
    reason,
  };
}

function levelsFrom(chart: ChartEvidence): Array<{ price: number; type: 'SUPPORT' | 'RESISTANCE' | 'SWING_HIGH' | 'SWING_LOW' }> {
  const levels: Array<{ price: number; type: 'SUPPORT' | 'RESISTANCE' | 'SWING_HIGH' | 'SWING_LOW' }> = [];
  for (const level of chart.keyLevels) {
    if (level.type === 'SUPPORT' || level.type === 'RESISTANCE') levels.push({ price: level.price, type: level.type });
  }
  for (const swing of chart.swingPoints) {
    levels.push({ price: swing.price, type: swing.type === 'HIGH' ? 'SWING_HIGH' : 'SWING_LOW' });
  }
  for (const brokenLevel of chart.brokenLevels) {
    levels.push({ price: brokenLevel, type: 'RESISTANCE' });
  }
  return levels.filter((level, index, all) => all.findIndex(candidate => candidate.price === level.price && candidate.type === level.type) === index);
}

function visiblePrices(...charts: ChartEvidence[]): number[] {
  return [...new Set(charts.flatMap(chart => [
    chart.currentPrice,
    ...chart.swingPoints.map(point => point.price),
    ...chart.keyLevels.map(level => level.price),
    ...chart.brokenLevels,
    ...chart.candles.flatMap(candle => [candle.open, candle.high, candle.low, candle.close]),
  ]).filter((price): price is number => price !== null))];
}

function findStop(chart: ChartEvidence, direction: 'BUY' | 'SELL', entry: number): number | null {
  const swings = chart.swingPoints
    .filter(point => direction === 'BUY' ? point.type === 'LOW' && point.price < entry : point.type === 'HIGH' && point.price > entry)
    .map(point => point.price);
  if (!swings.length) return null;
  const nearestSwing = direction === 'BUY' ? Math.max(...swings) : Math.min(...swings);
  const visibleBufferExtremes = chart.candles
    .map(candle => direction === 'BUY' ? candle.low : candle.high)
    .filter(price => direction === 'BUY' ? price < nearestSwing : price > nearestSwing)
    .sort((first, second) => direction === 'BUY' ? second - first : first - second);
  const averageBuffer = (chart.averageCandleRange ?? averageClosedCandleRange(chart) ?? 0) * 0.1;
  return visibleBufferExtremes[0] ?? (averageBuffer > 0 ? direction === 'BUY' ? nearestSwing - averageBuffer : nearestSwing + averageBuffer : null);
}

function findTargets(charts: ChartEvidence[], direction: 'BUY' | 'SELL', entry: number, stop: number): TradeTarget[] {
  const candidates = [...new Set(charts.flatMap(chart => levelsFrom(chart).map(level => level.price)))]
    .filter(price => direction === 'BUY' ? price > entry : price < entry)
    .filter(price => price !== stop)
    .sort((first, second) => direction === 'BUY' ? first - second : second - first);
  const targets: TradeTarget[] = [];
  for (const price of candidates) {
    if (targets.some(target => target.price === price)) continue;
    const riskReward = Math.abs(price - entry) / Math.abs(entry - stop);
    if (riskReward < 1.5) continue;
    targets.push({
      price,
      label: `TP${targets.length + 1}` as TradeTarget['label'],
      riskReward,
      distance: Math.abs(price - entry),
      distanceUnit: 'price points',
    });
    if (targets.length === 3) break;
  }
  return targets;
}

function makeTradeResult(
  evidence: ScreenshotEvidence,
  chart1h: ChartEvidence,
  chart15m: ChartEvidence,
  symbol: string,
  bias: TrendBias,
  structure: TrendBias,
  direction: 'BUY' | 'SELL',
  orderType: 'market' | 'buy_limit' | 'sell_limit',
  entry: number,
  stop: number,
  targets: TradeTarget[],
  averageRange: number,
  managementStyle: ManagementStyle,
  now: Date,
  uploadedAt: Date,
): ScreenshotAnalysis {
  const visible = visiblePrices(chart1h, chart15m);
  const selectedTargets = managementStyle === 'C' ? targets.slice(0, 3) : managementStyle === 'D' ? targets.slice(0, 1) : targets.slice(0, 2);
  const check = selectedTargets.length ? validateTradeLevels(direction, entry, stop, selectedTargets[0].price, visible) : { valid: false, reason: 'NO_VISIBLE_TARGET' };
  if (!check.valid || !selectedTargets.length) {
    return commonResult(evidence, `NO TRADE. ${check.reason || 'No fully validated visible target meets the required risk/reward.'}`, ['A level-order, visible-price, or TP1 risk/reward check failed.'], bias, describe15m(chart15m, structure, false), symbol, managementStyle, now, uploadedAt);
  }

  const stopDistance = Math.abs(entry - stop);
  const warnings = [
    'Beta idea only. Direction is derived from validated screenshot evidence under Strategy ' + STRATEGY_VERSION + '.',
    ...evidence.evidenceWarnings,
  ];
  const extended = chart1h.extendedMove === true;
  if (extended) warnings.push('The 1H move is marked extended; this idea is limited to a retest order with low confidence.');
  const confidence: Confidence = orderType !== 'market' || extended || stopDistance < averageRange || targets[0].riskReward < 2
    ? 'low'
    : targets[0].riskReward >= 2.5 && stopDistance >= averageRange * 1.25
      ? 'high'
      : 'medium';
  const invalidation = orderType === 'market'
    ? direction === 'BUY' ? `The idea is invalid if 15M closes below the visible swing stop at ${stop}. Never widen the stop.` : `The idea is invalid if 15M closes above the visible swing stop at ${stop}. Never widen the stop.`
    : direction === 'BUY' ? `Cancel before fill if a closed 15M candle breaks back below the retest level at ${entry}. Never widen the stop.` : `Cancel before fill if a closed 15M candle breaks back above the retest level at ${entry}. Never widen the stop.`;
  const screenshotTime = uploadedAt.toISOString();
  return {
    strategyVersion: STRATEGY_VERSION,
    symbol,
    bias1h: bias,
    structure15m: describe15m(chart15m, structure, false),
    decision: direction,
    orderType,
    entry,
    stopLoss: stop,
    stopDistance,
    distanceUnit: 'price points',
    takeProfits: selectedTargets,
    expiryCandles: orderType === 'market' ? null : LIMIT_EXPIRY_CANDLES,
    invalidation,
    rationale: [
      `The 1H screenshot shows a ${bias} sequence of visible swing highs and lows.`,
      `The 15M screenshot shows ${structure} swings and a closed candle consistent with ${direction}.`,
      orderType === 'market'
        ? `The last visible price is at a ${direction === 'BUY' ? 'support' : 'resistance'} level within 0.2 average 15M candle ranges.`
        : `The visible broken level at ${entry} is set as an 8-candle ${orderType.replace('_', ' ')} retest.`,
      `All levels are sourced from visible screenshot prices; TP1 is ${targets[0].riskReward.toFixed(2)}R.`,
    ],
    confidence,
    warnings,
    screenshotTime,
    generatedAt: now.toISOString(),
    managementStyle,
    currentPrice: chart15m.currentPrice,
    supportResistance: nearestSupportResistance(chart15m, chart15m.currentPrice),
    whatWouldMakeThisATrade: 'The visible 15M retest and risk levels must remain valid; cancel if the setup level breaks before entry.',
    reason: `${direction} is a Beta idea, not an execution instruction. Verify the visible levels; screenshot prices can become stale.`,
  };
}

export function decideScreenshotTrade(
  evidence: ScreenshotEvidence,
  _candidateValue?: unknown,
  options: { managementStyle?: ManagementStyle; now?: Date; uploadedAt?: Date; screenshotTakenJustNow?: boolean } = {},
): ScreenshotAnalysis {
  const now = options.now ?? new Date();
  const uploadedAt = options.uploadedAt ?? now;
  const screenshotTakenJustNow = options.screenshotTakenJustNow !== false;
  const managementStyle = options.managementStyle ?? configuredManagementStyle();
  const chart1h = getChartByTimeframe(evidence, '1H');
  const chart15m = getChartByTimeframe(evidence, '15M');
  const symbol = chart1h?.instrument && chart1h.instrument === chart15m?.instrument ? chart1h.instrument : null;
  const bias = deriveOneHourBias(chart1h);
  const structure = derive15mStructure(chart15m);
  const spike = hasRecentSpike(chart15m);
  const averageRange = averageClosedCandleRange(chart15m);
  const warnings: string[] = [...evidence.evidenceWarnings];
  const invalidEvidence = evidence.validationIssues.length > 0 || !chart1h || !chart15m || !symbol;
  const staleEvidence = isStale(screenshotTakenJustNow);

  if (evidence.validationIssues.length) warnings.push(...evidence.validationIssues);
  if (!chart1h || !chart15m || !symbol) warnings.push('A matching 1H and 15M pair could not be verified.');
  if (staleEvidence) warnings.push('Screenshot was marked as not taken just now; context only.');

  if (structure === 'range' || structure === 'unclear') warnings.push('The 15M swing sequence is mixed or ranging.');
  if (chart1h?.extendedMove === true) warnings.push('The visible 1H move is extended; only a low-confidence retest may qualify.');
  if (spike) warnings.push('One of the last three closed 15M candles is larger than three times the preceding average range.');

  const noTradeReason = invalidEvidence
    ? 'NO TRADE. The screenshots are missing, unreadable, mismatched, or required price evidence is invalid.'
    : staleEvidence
      ? 'NO TRADE. These screenshots are context only because of the timing selection or visible chart date.'
      : spike
        ? 'NO TRADE. High volatility is visible; wait for a new 15M structure.'
        : bias === 'range' || bias === 'unclear'
          ? 'NO TRADE. The visible 1H swing sequence does not establish a directional bias.'
          : !chart1h || !chart15m || !symbol || !averageRange
            ? 'NO TRADE. A readable 15M range estimate is needed to size the stop safely.'
            : structure !== bias
              ? 'NO TRADE. The 15M structure does not confirm the 1H directional bias.'
              : 'NO TRADE. No visible 15M entry and swing-based risk plan passed every safety check.';
  const noTrade = () => commonResult(evidence, noTradeReason, warnings, bias, describe15m(chart15m, structure, spike), symbol, managementStyle, now, uploadedAt);

  if (invalidEvidence || staleEvidence || spike || !chart1h || !chart15m || !symbol || !averageRange) return noTrade();
  if (bias !== 'bullish' && bias !== 'bearish' || structure !== bias) return noTrade();

  const direction = bias === 'bullish' ? 'BUY' : 'SELL';
  const lastCandleDirection = chart15m.candles.length
    ? chart15m.candles.at(-1)!.close > chart15m.candles.at(-1)!.open ? 'BULLISH' : chart15m.candles.at(-1)!.close < chart15m.candles.at(-1)!.open ? 'BEARISH' : 'DOJI'
    : chart15m.lastCandleDirection;
  const triggerConfirmed = direction === 'BUY' ? lastCandleDirection === 'BULLISH' : lastCandleDirection === 'BEARISH';
  if (!triggerConfirmed) return noTrade();

  const currentPrice = chart15m.currentPrice;
  if (currentPrice === null) return noTrade();
  const levels = levelsFrom(chart15m);
  const marketCandidates = levels
    .filter(level => direction === 'BUY' ? level.type === 'SUPPORT' || level.type === 'SWING_LOW' : level.type === 'RESISTANCE' || level.type === 'SWING_HIGH')
    .filter(level => direction === 'BUY' ? level.price <= currentPrice : level.price >= currentPrice)
    .filter(level => Math.abs(currentPrice - level.price) <= averageRange * MARKET_LEVEL_RANGE_FRACTION)
    .sort((first, second) => Math.abs(currentPrice - first.price) - Math.abs(currentPrice - second.price));

  const candidates: Array<{ entry: number; orderType: 'market' | 'buy_limit' | 'sell_limit' }> = [];
  if (chart1h.extendedMove !== true && marketCandidates.length) candidates.push({ entry: currentPrice, orderType: 'market' });

  const brokenCandidates = levels
    .filter(level => chart15m.brokenLevels.includes(level.price))
    .filter(level => direction === 'BUY' ? level.type === 'RESISTANCE' && level.price < currentPrice : level.type === 'SUPPORT' && level.price > currentPrice)
    .filter(level => Math.abs(currentPrice - level.price) <= averageRange * LIMIT_MAX_DISTANCE_RANGES)
    .sort((first, second) => Math.abs(currentPrice - first.price) - Math.abs(currentPrice - second.price));
  if (brokenCandidates.length) {
    candidates.push({ entry: brokenCandidates[0].price, orderType: direction === 'BUY' ? 'buy_limit' : 'sell_limit' });
  }

  for (const candidate of candidates) {
    const stop = findStop(chart15m, direction, candidate.entry);
    if (stop === null) continue;
    const stopDistance = Math.abs(candidate.entry - stop);
    if (stopDistance < averageRange * MIN_STOP_RANGE_MULTIPLIER || stopDistance > averageRange * MAX_STOP_RANGE_MULTIPLIER) continue;
    const targets = findTargets([chart15m, chart1h], direction, candidate.entry, stop);
    if (!targets.length) continue;
    const plan = makeTradeResult(evidence, chart1h, chart15m, symbol, bias, structure, direction, candidate.orderType, candidate.entry, stop, targets, averageRange, managementStyle, now, uploadedAt);
    if (plan.decision === 'BUY' || plan.decision === 'SELL') return plan;
  }

  return noTrade();
}

export function validateTradeLevels(
  direction: 'BUY' | 'SELL',
  entry: number,
  stopLoss: number,
  takeProfit1: number,
  visiblePrices: number[],
): { valid: boolean; riskReward: number; reason: string | null } {
  if (![entry, stopLoss, takeProfit1].every(price => Number.isFinite(price) && price > 0)) return { valid: false, riskReward: 0, reason: 'LEVEL_NOT_FINITE' };
  const ordered = direction === 'BUY' ? stopLoss < entry && entry < takeProfit1 : stopLoss > entry && entry > takeProfit1;
  if (!ordered) return { valid: false, riskReward: 0, reason: 'LEVEL_ORDER_INVALID' };
  if (![entry, takeProfit1].every(price => visiblePrices.includes(price))) return { valid: false, riskReward: 0, reason: 'LEVEL_NOT_VISIBLE' };
  const riskReward = Math.abs(takeProfit1 - entry) / Math.abs(entry - stopLoss);
  if (riskReward < 1.5) return { valid: false, riskReward, reason: 'TP1_RR_BELOW_1_5' };
  return { valid: true, riskReward, reason: null };
}

export function isLimitOrderExpired(candlesElapsed: number): boolean {
  return Number.isFinite(candlesElapsed) && candlesElapsed >= LIMIT_EXPIRY_CANDLES;
}

export function isLimitOrderInvalidated(direction: 'BUY' | 'SELL', currentPrice: number, invalidationLevel: number): boolean {
  if (![currentPrice, invalidationLevel].every(Number.isFinite)) return true;
  return direction === 'BUY' ? currentPrice < invalidationLevel : currentPrice > invalidationLevel;
}

export function managementPlan(style: ManagementStyle): string {
  switch (style) {
    case 'A': return 'Style A: close 50% at TP1; move the remaining stop to entry only after TP1 is reached; close the remaining 50% at TP2; never widen the stop.';
    case 'B': return 'Style B: no breakeven move; preserve the original stop while following the selected targets.';
    case 'C': return 'Style C: use TP1, TP2, and TP3; allocations are not specified, so no R outcome is estimated.';
    case 'D': return 'Style D: use TP1 as a single target; no partial-position outcome is estimated.';
  }
}

export function getPositionSizeEstimate(symbol: string, stopDistance: number, riskAmount: number): { lots: number; assumption: string } | null {
  if (!Number.isFinite(stopDistance) || stopDistance <= 0 || !Number.isFinite(riskAmount) || riskAmount <= 0) return null;
  if (symbol === 'XAUUSD') return { lots: riskAmount / (stopDistance * 100), assumption: 'Estimated using 100 oz per standard lot; broker contract specifications can differ.' };
  if (['EURUSD', 'GBPUSD', 'AUDUSD', 'NZDUSD'].includes(symbol)) {
    const pipsAtStop = stopDistance / 0.0001;
    return { lots: riskAmount / (pipsAtStop * 10), assumption: 'Estimated for a USD account and a standard 100,000-unit lot; verify broker specifications.' };
  }
  return null;
}

export function resultForOutcome(style: ManagementStyle, outcome: string, tp1R: number | null, tp2R: number | null, tp1Hit: boolean): number | null {
  if (outcome === 'NEVER_TRIGGERED' || outcome === 'EXPIRED') return null;
  if (outcome === 'SL_HIT') {
    if (style === 'A' && tp1Hit && tp1R !== null) return Number((0.5 * tp1R).toFixed(3));
    if (style === 'B' && tp1Hit && tp1R !== null) return Number((0.5 * tp1R - 0.5).toFixed(3));
    return -1;
  }
  if (outcome === 'TP1_HIT') return style === 'D' && tp1R !== null ? Number(tp1R.toFixed(3)) : null;
  if (outcome === 'TP2_HIT' && tp1R !== null && tp2R !== null) return Number(((tp1R + tp2R) / 2).toFixed(3));
  return null;
}
