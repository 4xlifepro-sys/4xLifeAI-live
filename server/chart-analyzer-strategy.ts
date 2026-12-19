export interface ChartStructureEvidence {
  timeframe?: unknown;
  trend?: unknown;
  marketStructure?: unknown;
  swingHighs?: unknown;
  swingLows?: unknown;
  recentCandleRanges?: unknown;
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

function timeframeMinutes(value: unknown): number | null {
  const label = String(value || '').toUpperCase().trim();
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

function structureBias(chart: ChartStructureEvidence): 'BUY' | 'SELL' | null {
  const structure = String(chart.marketStructure || '').toUpperCase();
  const hasHigherHighs = /\bHH\b/.test(structure) || /higher\s+highs?/.test(structure.toLowerCase());
  const hasHigherLows = /\bHL\b/.test(structure) || /higher\s+lows?/.test(structure.toLowerCase());
  const hasLowerHighs = /\bLH\b/.test(structure) || /lower\s+highs?/.test(structure.toLowerCase());
  const hasLowerLows = /\bLL\b/.test(structure) || /lower\s+lows?/.test(structure.toLowerCase());
  const bullishBreak = /(?:\bBOS\b|break\s+of\s+structure).{0,20}\b(?:UP|BULLISH|HIGHER)\b/i.test(structure)
    || /\b(?:UP|BULLISH|HIGHER)\b.{0,20}(?:\bBOS\b|break\s+of\s+structure)/i.test(structure);
  const bearishBreak = /(?:\bBOS\b|break\s+of\s+structure).{0,20}\b(?:DOWN|BEARISH|LOWER)\b/i.test(structure)
    || /\b(?:DOWN|BEARISH|LOWER)\b.{0,20}(?:\bBOS\b|break\s+of\s+structure)/i.test(structure);
  const bullish = (hasHigherHighs && hasHigherLows) || bullishBreak;
  const bearish = (hasLowerHighs && hasLowerLows) || bearishBreak;
  if (bullish === bearish) return null;
  return bullish ? 'BUY' : 'SELL';
}

function chartTrendBias(chart: ChartStructureEvidence): 'BUY' | 'SELL' | null {
  const structure = structureBias(chart);
  if (structure) return structure;
  const trend = String(chart.trend || '').trim().toLowerCase();
  if (trend.includes('bull')) return 'BUY';
  if (trend.includes('bear')) return 'SELL';
  return null;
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
  result.trade = 'WAIT';
  result.status = 'WAITING';
  result.entryType = 'WAITING';
  result.confidence = 15;
  result.riskReward = 'N/A';
  result.stopLoss = 'N/A';
  result.tp1 = 'N/A';
  result.tp2 = 'N/A';
  result.tp3 = 'N/A';
  result.reasoning = appendField(result.reasoning, `Wait: ${reason}`);
  result.warnings = appendField(result.warnings, `Strategy gate: ${reason}`);
  return result;
}

export function applyChartAnalyzerStrategy(
  source: ChartAnalyzerStrategyResult,
  visibleImageTimeframes: Array<string | null>,
): ChartAnalyzerStrategyResult {
  const result = { ...source };
  const screenshotPrice = priceValue(result.screenshotMarketPrice);
  if (!screenshotPrice) {
    result.screenshotMarketPrice = 'N/A';
    result.entry = 'N/A';
    result.support = 'N/A';
    result.resistance = 'N/A';
    return setWait(result, 'no readable right-axis last price; entry blocked.');
  }


  result.screenshotMarketPrice = String(result.screenshotMarketPrice).trim();
  result.entry = result.screenshotMarketPrice;

  const timeframeIndexes = visibleImageTimeframes
    .map((timeframe, index) => ({ timeframe: String(timeframe || '').trim().toUpperCase(), index }))
    .filter((item) => item.timeframe && timeframeMinutes(item.timeframe) !== null);
  const rawCharts = Array.isArray(result.charts) ? result.charts as ChartStructureEvidence[] : [];
  const hasInvalidVisibleTimeframe = visibleImageTimeframes.some((timeframe) => timeframeMinutes(timeframe) === null);
  const hasMisalignedChartEvidence = timeframeIndexes.some(({ timeframe, index }) =>
    timeframeMinutes(rawCharts[index]?.timeframe) !== timeframeMinutes(timeframe),
  );
  if (!timeframeIndexes.length || rawCharts.length !== timeframeIndexes.length || hasInvalidVisibleTimeframe || hasMisalignedChartEvidence) {
    result.support = 'N/A';
    result.resistance = 'N/A';
    return setWait(result, 'verified chart timeframes or visible structure evidence is missing.');
  }

  const charts = timeframeIndexes.map(({ timeframe, index }) => ({ ...rawCharts[index], timeframe }));
  const orderedCharts = [...charts].sort((left, right) =>
    (timeframeMinutes(right.timeframe) || 0) - (timeframeMinutes(left.timeframe) || 0),
  );
  const higherChart = orderedCharts[0];
  const entryChart = orderedCharts[orderedCharts.length - 1];
  const higherStructureBias = structureBias(higherChart);
  const higherTrend = String(higherChart.trend || '').trim();
  result.trend = higherStructureBias === 'BUY'
    ? 'Bullish'
    : higherStructureBias === 'SELL'
      ? 'Bearish'
      : /^(bullish|bearish|range)$/i.test(higherTrend) ? higherTrend : 'Range';
  result.marketStructure = String(higherChart.marketStructure || result.marketStructure || 'Mixed / Unclear');
  const direction = String(result.trade || '').trim().toUpperCase();

  if (direction !== 'BUY' && direction !== 'SELL') {
    result.support = '';
    result.resistance = '';
    return setWait(result, 'no directional setup was confirmed by the chart evidence.');
  }

  const precision = symbolPrecision(result.instrument);
  const tick = 10 ** -precision;
  const allHighs = distinctLevels(charts.flatMap((chart) => positiveValues(chart.swingHighs)), tick);
  const allLows = distinctLevels(charts.flatMap((chart) => positiveValues(chart.swingLows)), tick);
  const supportLevels = allLows.filter((level) => level < screenshotPrice);
  const resistanceLevels = allHighs.filter((level) => level > screenshotPrice);
  const nearestSupport = supportLevels.length ? supportLevels[supportLevels.length - 1] : null;
  const nearestResistance = resistanceLevels.length ? resistanceLevels[0] : null;
  result.support = nearestSupport === null ? '' : formatPrice(nearestSupport, precision);
  result.resistance = nearestResistance === null ? '' : formatPrice(nearestResistance, precision);

  const higherBias = structureBias(higherChart);
  const lowerBias = chartTrendBias(entryChart);
  const timeframeAgreement = charts.length === 1
    ? higherBias === direction
    : higherBias === direction && lowerBias === direction;
  result.tfStatus = charts.length === 1 ? 'SINGLE' : timeframeAgreement ? 'ALIGNED' : 'CONFLICT';
  result.tfNote = charts.length === 1 ? '' : timeframeAgreement
    ? 'Visible chart structures agree with the requested direction.'
    : 'Visible chart structures disagree with the requested direction.';

  const ranges = positiveValues(entryChart.recentCandleRanges).slice(-20);
  if (ranges.length < 6) return setWait(result, 'not enough visible entry-chart candles to check volatility and stop size.');
  const baselineRanges = ranges.slice(0, -3);
  const averageRange = baselineRanges.reduce((total, value) => total + value, 0) / baselineRanges.length;
  if (!(averageRange > 0)) return setWait(result, 'entry-chart candle range is unreadable.');
  const hasSpike = ranges.slice(-3).some((range) => range > averageRange * 3);

  const swingStopLevels = (direction === 'BUY'
    ? positiveValues(entryChart.swingLows).filter((level) => level < screenshotPrice)
    : positiveValues(entryChart.swingHighs).filter((level) => level > screenshotPrice))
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

  if (failures.length) return setWait(result, failures.join(' '));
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
