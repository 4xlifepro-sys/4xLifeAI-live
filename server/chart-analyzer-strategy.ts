export interface ChartStructureEvidence {
  timeframe?: unknown;
  trend?: unknown;
  marketStructure?: unknown;
  swingHighs?: unknown;
  swingLows?: unknown;
  recentCandleRanges?: unknown;
  visiblePriceRange?: unknown;
}

export interface ChartAnalyzerStrategyResult {
  [key: string]: any;
}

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

function visiblePriceBounds(chart: ChartStructureEvidence): { low: number; high: number } | null {
  if (!chart.visiblePriceRange || typeof chart.visiblePriceRange !== 'object') return null;
  const range = chart.visiblePriceRange as { low?: unknown; high?: unknown };
  const low = priceValue(range.low);
  const high = priceValue(range.high);
  return low !== null && high !== null && low <= high ? { low, high } : null;
}

function visibleSwingValues(chart: ChartStructureEvidence, field: 'swingHighs' | 'swingLows'): number[] {
  const bounds = visiblePriceBounds(chart);
  if (!bounds) return [];
  return positiveValues(chart[field]).filter((level) => level >= bounds.low && level <= bounds.high);
}

function structureBias(chart: ChartStructureEvidence, currentPrice?: number): 'BUY' | 'SELL' | null {
  const highs = visibleSwingValues(chart, 'swingHighs');
  const lows = visibleSwingValues(chart, 'swingLows');
  if (highs.length < 2 || lows.length < 2) return null;
  const previousHigh = highs[highs.length - 2];
  const latestHigh = highs[highs.length - 1];
  const previousLow = lows[lows.length - 2];
  const latestLow = lows[lows.length - 1];
  const higherHighs = latestHigh > previousHigh;
  const lowerHighs = latestHigh < previousHigh;
  const higherLows = latestLow > previousLow;
  const lowerLows = latestLow < previousLow;
  if (higherHighs && higherLows) return 'BUY';
  if (lowerHighs && lowerLows) return 'SELL';
  const bounds = visiblePriceBounds(chart);
  if (bounds && currentPrice !== undefined) {
    const midpoint = (bounds.low + bounds.high) / 2;
    if (lowerHighs && currentPrice < midpoint) return 'SELL';
    if (higherHighs && currentPrice > midpoint) return 'BUY';
  }
  return null;
}

function structureLabel(chart: ChartStructureEvidence, currentPrice?: number): string {
  const highs = visibleSwingValues(chart, 'swingHighs');
  const lows = visibleSwingValues(chart, 'swingLows');
  const bias = structureBias(chart, currentPrice);
  if (bias === 'BUY') {
    return highs.length > 1 && lows.length > 1 && highs[highs.length - 1] > highs[highs.length - 2]
      && lows[lows.length - 1] > lows[lows.length - 2] ? 'HH + HL' : 'Higher highs; price in upper half';
  }
  if (bias === 'SELL') {
    return highs.length > 1 && lows.length > 1 && highs[highs.length - 1] < highs[highs.length - 2]
      && lows[lows.length - 1] < lows[lows.length - 2] ? 'LH + LL' : 'Lower highs; price in lower half';
  }
  return 'Mixed / Unclear';
}

function chartTrendBias(chart: ChartStructureEvidence, currentPrice?: number): 'BUY' | 'SELL' | null {
  return structureBias(chart, currentPrice);
}

function appendField(value: unknown, note: string): string {
  const text = String(value || '').trim();
  return text ? `${text} ${note}` : note;
}

function symbolPrecision(value: unknown): number {
  const symbol = String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (symbol.includes('JPY')) return 3;
  if (symbol.includes('XAU') || symbol.includes('XAG') || symbol.includes('GOLD') || symbol.includes('SILVER')) return 2;
  return 5;
}

function formatPrice(value: number, digits: number): string {
  return value.toFixed(digits);
}

function distinctLevels(levels: number[], tick: number): number[] {
  return [...levels].sort((left, right) => left - right).filter((level, index, ordered) =>
    index === 0 || Math.abs(level - ordered[index - 1]) >= tick * 0.5,
  );
}

function setWait(result: ChartAnalyzerStrategyResult, reason: string): ChartAnalyzerStrategyResult {
  const plainReason = String(reason || 'the chart does not show a clear setup yet.')
    .replace(/\bnull\b/gi, 'unreadable')
    .replace(/\bevidence is missing\b/gi, 'visible chart details could not be verified')
    .replace(/\bStrategy gate:\s*/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  result.trade = 'WAIT';
  result.status = 'WAITING';
  result.entryType = 'WAITING';
  result.limitPlanValidated = false;
  result.limitExpiryCandles = undefined;
  result.limitExpiryTimeframe = undefined;
  result.limitExpiryMinutes = undefined;
  result.limitExpiryLabel = undefined;
  result.confidence = 15;
  result.riskReward = 'N/A';
  result.stopLoss = 'N/A';
  result.tp1 = 'N/A';
  result.tp2 = 'N/A';
  result.tp3 = 'N/A';
  result.reasoning = `Wait: ${plainReason}`;
  result.warnings = plainReason;
  for (const field of ['timeframe', 'trend', 'marketStructure', 'tfNote']) {
    if (typeof result[field] === 'string') {
      result[field] = result[field].replace(/\bnull\b/gi, 'unavailable').trim();
    }
  }
  return result;
}

export function applyChartAnalyzerStrategy(
  source: ChartAnalyzerStrategyResult,
  visibleImageTimeframes: Array<string | null>,
): ChartAnalyzerStrategyResult {
  const result = { ...source };
  result.limitPlanValidated = false;
  const rawCharts = Array.isArray(result.charts) ? result.charts as ChartStructureEvidence[] : [];
  const normalizedVisibleTimeframes = visibleImageTimeframes.map(normalizeChartTimeframe);
  const allVisibleTimeframesReadable = normalizedVisibleTimeframes.length > 0 && normalizedVisibleTimeframes.every((timeframe) => timeframe !== null);
  result.timeframe = allVisibleTimeframesReadable ? normalizedVisibleTimeframes.join('/') : '';
  if (!allVisibleTimeframesReadable) {
    result.tfStatus = 'SINGLE';
    result.tfNote = '';
  }
  const precision = symbolPrecision(result.instrument);
  const tick = 10 ** -precision;
  const screenshotPrice = priceValue(result.screenshotMarketPrice);
  if (!screenshotPrice) {
    result.screenshotMarketPrice = 'N/A';
    result.entry = 'N/A';
    result.support = 'N/A';
    result.resistance = 'N/A';
    return setWait(result, 'the right-axis last price could not be read; the visible chart levels are for context only.');
  }

  const visibleHighs = distinctLevels(rawCharts.flatMap((chart) => visibleSwingValues(chart, 'swingHighs')), tick);
  const visibleLows = distinctLevels(rawCharts.flatMap((chart) => visibleSwingValues(chart, 'swingLows')), tick);
  result.screenshotMarketPrice = String(result.screenshotMarketPrice).trim();
  result.entry = result.screenshotMarketPrice;

  const timeframeIndexes = normalizedVisibleTimeframes
    .map((timeframe, index) => ({ timeframe, index }))
    .filter((item): item is { timeframe: string; index: number } => item.timeframe !== null);
  const allHighs = visibleHighs;
  const allLows = visibleLows;
  const supportLevels = allLows.filter((level) => level < screenshotPrice);
  const resistanceLevels = allHighs.filter((level) => level > screenshotPrice);
  const nearestSupport = supportLevels.length ? supportLevels[supportLevels.length - 1] : null;
  const nearestResistance = resistanceLevels.length ? resistanceLevels[0] : null;
  result.support = nearestSupport === null ? 'N/A' : formatPrice(nearestSupport, precision);
  result.resistance = nearestResistance === null ? 'N/A' : formatPrice(nearestResistance, precision);

  const hasInvalidVisibleTimeframe = normalizedVisibleTimeframes.some((timeframe) => timeframe === null);
  const hasMisalignedChartEvidence = timeframeIndexes.some(({ timeframe, index }) =>
    timeframeMinutes(rawCharts[index]?.timeframe) !== timeframeMinutes(timeframe),
  );
  if (!timeframeIndexes.length || rawCharts.length !== visibleImageTimeframes.length || hasInvalidVisibleTimeframe || hasMisalignedChartEvidence) {
    result.timeframe = '';
    result.tfStatus = 'SINGLE';
    result.tfNote = '';
    return setWait(result, 'the chart timeframes or matching chart details could not be verified.');
  }

  const charts = timeframeIndexes.map(({ timeframe, index }) => ({ ...rawCharts[index], timeframe }));
  result.timeframe = normalizedVisibleTimeframes.join('/');
  const orderedCharts = [...charts].sort((left, right) =>
    (timeframeMinutes(right.timeframe) || 0) - (timeframeMinutes(left.timeframe) || 0),
  );
  const higherChart = orderedCharts[0];
  const entryChart = orderedCharts[orderedCharts.length - 1];
  const higherStructureBias = structureBias(higherChart, screenshotPrice);
  result.trend = higherStructureBias === 'BUY'
    ? 'Bullish'
    : higherStructureBias === 'SELL' ? 'Bearish' : 'Range';
  result.marketStructure = structureLabel(higherChart, screenshotPrice);
  const modelDirection = String(result.trade || '').trim().toUpperCase();
  const higherBias = higherStructureBias;
  const lowerBias = chartTrendBias(entryChart, screenshotPrice);
  const timeframeAgreement = charts.length === 1
    ? higherBias !== null
    : higherBias !== null && lowerBias !== null && higherBias === lowerBias;
  const agreedBiasDirection = higherBias !== null && lowerBias !== null && higherBias === lowerBias
    ? higherBias
    : null;
  const direction = modelDirection === 'BUY' || modelDirection === 'SELL'
    ? modelDirection
    : agreedBiasDirection || '';
  result.tfStatus = charts.length === 1 ? 'SINGLE'
    : higherBias !== null && lowerBias !== null ? timeframeAgreement ? 'ALIGNED' : 'CONFLICT'
      : 'SINGLE';
  result.tfNote = result.tfStatus === 'SINGLE' ? '' : timeframeAgreement
    ? `${higherChart.timeframe} and ${entryChart.timeframe} structures agree.`
    : `${higherChart.timeframe} and ${entryChart.timeframe} structures disagree.`;

  if (direction !== 'BUY' && direction !== 'SELL') {
    const higherDescription = higherBias === 'BUY' ? 'bullish' : higherBias === 'SELL' ? 'bearish' : 'unclear';
    const entryDescription = lowerBias === 'BUY' ? 'rising' : lowerBias === 'SELL' ? 'falling' : 'unclear';
    const reason = higherBias !== null && lowerBias !== null && higherBias !== lowerBias
      ? `${higherChart.timeframe} structure is ${higherDescription} while ${entryChart.timeframe} is ${entryDescription}; wait for a clear structure.`
      : `${higherChart.timeframe} structure is ${higherDescription} and ${entryChart.timeframe} structure is ${entryDescription}; no direction is confirmed yet.`;
    return setWait(result, reason);
  }

  const timeframeAgreementWithDirection = charts.length === 1
    ? higherBias === direction
    : higherBias === direction && lowerBias === direction;
  result.tfStatus = charts.length === 1 ? 'SINGLE' : timeframeAgreementWithDirection ? 'ALIGNED' : 'CONFLICT';
  result.tfNote = charts.length === 1 ? '' : timeframeAgreementWithDirection
    ? `${higherChart.timeframe} and ${entryChart.timeframe} structures agree with ${direction}.`
    : `${higherChart.timeframe} and ${entryChart.timeframe} structures disagree with ${direction}.`;

  const ranges = positiveValues(entryChart.recentCandleRanges).slice(-20);
  if (ranges.length < 6) return setWait(result, 'not enough visible entry-chart candles to check volatility and stop size.');
  const baselineRanges = ranges.slice(0, -3);
  const averageRange = baselineRanges.reduce((total, value) => total + value, 0) / baselineRanges.length;
  if (!(averageRange > 0)) return setWait(result, 'entry-chart candle range is unreadable.');
  const hasSpike = ranges.slice(-3).some((range) => range > averageRange * 3);

  const swingStopLevels = (direction === 'BUY'
    ? visibleSwingValues(entryChart, 'swingLows').filter((level) => level < screenshotPrice)
    : visibleSwingValues(entryChart, 'swingHighs').filter((level) => level > screenshotPrice))
    .sort((left, right) => left - right);
  const nearestStopSwing = direction === 'BUY'
    ? (swingStopLevels.length ? swingStopLevels[swingStopLevels.length - 1] : null)
    : (swingStopLevels.length ? swingStopLevels[0] : null);
  const buffer = Math.max(tick, averageRange * 0.1);
  let stop = nearestStopSwing === null
    ? null
    : direction === 'BUY' ? nearestStopSwing - buffer : nearestStopSwing + buffer;
  const pipStep = tick * 10;
  if (stop !== null) {
    stop = direction === 'BUY' ? Math.floor(stop / tick) * tick : Math.ceil(stop / tick) * tick;
    const nearestPip = Math.round(stop / pipStep) * pipStep;
    if (Math.abs(stop - nearestPip) < tick * 0.1) stop += direction === 'BUY' ? -tick : tick;
  }
  const risk = stop === null ? 0 : Math.abs(screenshotPrice - stop);
  const stopRangeMultiple = risk / averageRange;

  const targetLevels = direction === 'BUY'
    ? resistanceLevels
    : supportLevels.slice().reverse();
  const firstTarget = targetLevels[0] ?? null;
  const secondTarget = targetLevels[1] ?? null;
  const thirdTarget = targetLevels[2] ?? null;
  const reward = firstTarget === null ? 0 : Math.abs(firstTarget - screenshotPrice);
  const rewardRisk = risk > 0 ? reward / risk : 0;
  const roomDistance = direction === 'BUY'
    ? (nearestResistance === null ? 0 : nearestResistance - screenshotPrice)
    : (nearestSupport === null ? 0 : screenshotPrice - nearestSupport);
  const roomMultiple = risk > 0 ? roomDistance / risk : 0;
  const directionalRoom = roomMultiple >= 1.5;

  const failures: string[] = [];
  if (higherBias !== direction) failures.push(`higher-timeframe structure does not support ${direction}; a bounce does not reverse the established swing structure.`);
  if (charts.length > 1 && !timeframeAgreement) failures.push('timeframe conflict: the visible higher- and entry-timeframe structures do not agree.');
  if (hasSpike) failures.push('high volatility, wait for structure.');
  if (nearestStopSwing === null || stop === null || !(risk > 0)) failures.push('no visible swing is available for a structural stop.');
  if (nearestStopSwing !== null && (stopRangeMultiple < 0.5 || stopRangeMultiple > 4)) failures.push('stop distance is outside 0.5x–4x the average entry-candle range.');
  if (!targetLevels.length) failures.push('no visible swing target exists beyond the entry.');
  if (!directionalRoom) failures.push('no room to the next level (needs at least 1.5x stop distance).');
  if (!(rewardRisk >= 1.5)) failures.push('real TP1 risk/reward is below 1.5R.');

  if (failures.length) {
    const marketBlockers = failures.filter((failure) =>
      failure.includes('no room to the next level')
      || failure.includes('real TP1 risk/reward is below 1.5R')
      || failure.includes('no visible swing target exists beyond the entry.')
      || failure.includes('stop distance is outside 0.5x–4x the average entry-candle range.')
      || failure.includes('high volatility, wait for structure'),
    );
    const limitBlockersAllowed = marketBlockers.length > 0 && marketBlockers.length === failures.length;
    const canConsiderLimitPlan = charts.length > 1
      && timeframeAgreementWithDirection
      && limitBlockersAllowed
      && nearestStopSwing !== null
      && stop !== null
      && stopRangeMultiple >= 0.5
      && stopRangeMultiple <= 4;

    if (canConsiderLimitPlan) {
      const retestLevels = visibleSwingValues(entryChart, direction === 'BUY' ? 'swingLows' : 'swingHighs')
        .filter((level) => direction === 'BUY' ? level < screenshotPrice : level > screenshotPrice)
        .sort((left, right) => direction === 'BUY' ? right - left : left - right);
      const planEntry = retestLevels[0] ?? null;
      const planStopStructures = planEntry === null ? [] : visibleSwingValues(entryChart, direction === 'BUY' ? 'swingLows' : 'swingHighs')
        .filter((level) => direction === 'BUY' ? level < planEntry : level > planEntry)
        .sort((left, right) => direction === 'BUY' ? right - left : left - right);
      const planStopStructure = planStopStructures[0] ?? null;
      const planBuffer = Math.max(tick, averageRange * 0.5);
      const planStop = planStopStructure === null ? null : direction === 'BUY'
        ? Math.floor((planStopStructure - planBuffer) / tick) * tick
        : Math.ceil((planStopStructure + planBuffer) / tick) * tick;
      const planTargetLevels = direction === 'BUY'
        ? visibleHighs.filter((level) => level > Math.max(planEntry ?? Number.POSITIVE_INFINITY, screenshotPrice))
        : visibleLows.filter((level) => level < Math.min(planEntry ?? Number.NEGATIVE_INFINITY, screenshotPrice)).slice().reverse();
      const planTarget1 = planTargetLevels[0] ?? null;
      const planTarget2 = planTargetLevels[1] ?? null;
      const planTarget3 = planTargetLevels[2] ?? null;
      const planRisk = planEntry === null || planStop === null ? 0 : Math.abs(planEntry - planStop);
      const planReward = planEntry === null || planTarget1 === null ? 0 : Math.abs(planTarget1 - planEntry);
      const planRewardRisk = planRisk > 0 ? planReward / planRisk : 0;
      const planStopRangeMultiple = planRisk / averageRange;
      const validPlanOrder = planEntry !== null && planStop !== null && planTarget1 !== null && (direction === 'BUY'
        ? planStop < planEntry && planEntry < planTarget1
        : planTarget1 < planEntry && planEntry < planStop);
      const validPlan = validPlanOrder
        && planRewardRisk >= 1.5
        && planStopRangeMultiple >= 0.5
        && planStopRangeMultiple <= 4;

      if (validPlan && planEntry !== null && planStop !== null && planTarget1 !== null) {
        const planScore = Math.min(80, Math.max(35,
          50 + Math.min(15, Math.floor((planRewardRisk - 1.5) * 10)) - (hasSpike ? 15 : 0),
        ));
        const formattedPlanTargets = [planTarget1, planTarget2, planTarget3].map((level) =>
          level === null ? '' : formatPrice(level, precision),
        );
        const expiryMinutes = (timeframeMinutes(entryChart.timeframe) || 0) * 8;
        result.trade = direction;
        result.status = 'PLANNED';
        result.entryType = `${direction} LIMIT`;
        result.limitPlanValidated = true;
        result.limitExpiryCandles = 8;
        result.limitExpiryTimeframe = String(entryChart.timeframe || '');
        result.limitExpiryMinutes = expiryMinutes;
        result.limitExpiryLabel = `8 ${entryChart.timeframe} candles`;
        result.entry = formatPrice(planEntry, precision);
        result.triggerPrice = result.entry;
        result.stopLoss = formatPrice(planStop, precision);
        result.tp1 = formattedPlanTargets[0];
        result.tp2 = formattedPlanTargets[1];
        result.tp3 = formattedPlanTargets[2];
        result.riskReward = `1:${planRewardRisk.toFixed(2)}`;
        result.confidence = planScore;
        result.reasoning = appendField(result.reasoning,
          `${direction} LIMIT plan at the visible retest level ${result.entry}; TP1 is the visible swing at ${result.tp1} (${planRewardRisk.toFixed(2)}R).`,
        );
        result.warnings = appendField(result.warnings,
          `Planned, not active until price reaches entry; expires after 8 ${entryChart.timeframe} candles.${hasSpike ? ' High volatility, wait for structure; this limit idea has low confidence.' : ''}`,
        );
        return result;
      }
    }

    return setWait(result, failures.join(' ') || 'no valid visible retest level supports a pending plan.');
  }
  if (modelDirection !== 'BUY' && modelDirection !== 'SELL') {
    return setWait(result, 'the timeframes agree, but no market-entry distance or risk/reward block justifies a limit plan.');
  }
  if (stop === null) return setWait(result, 'no visible swing is available for a structural stop.');

  const stopScore = stopRangeMultiple >= 0.75 && stopRangeMultiple <= 3 ? 15 : 10;
  const roomScore = 10 + Math.min(5, Math.floor((roomMultiple - 1.5) * 5));
  const rrScore = 10 + Math.min(5, Math.floor((rewardRisk - 1.5) * 3.333));
  const timeframeScore = charts.length === 1 ? 10 : 20;
  const score = Math.min(80, timeframeScore + roomScore + rrScore + stopScore + 15);
  const formattedTargets = [firstTarget, secondTarget, thirdTarget].map((level) =>
    level === null ? '' : formatPrice(level, precision),
  );

  result.trade = direction;
  result.status = 'PLANNED';
  result.entry = formatPrice(screenshotPrice, precision);
  result.screenshotMarketPrice = result.entry;
  result.stopLoss = formatPrice(stop, precision);
  result.tp1 = formattedTargets[0];
  result.tp2 = formattedTargets[1];
  result.tp3 = formattedTargets[2];
  result.riskReward = `1:${rewardRisk.toFixed(2)}`;
  result.confidence = score;
  result.reasoning = appendField(result.reasoning, `Server checks passed: ${direction} structure, visible target at ${formattedTargets[0]}, ${rewardRisk.toFixed(2)}R to TP1.`);
  result.warnings = String(result.warnings || '').trim();
  return result;
}
