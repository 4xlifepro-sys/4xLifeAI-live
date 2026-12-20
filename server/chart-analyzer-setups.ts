export type SetupDirection = 'BUY' | 'SELL';

export type ScreenshotSetupType =
  | 'trend_continuation'
  | 'support_resistance_rejection'
  | 'pullback'
  | 'breakout_retest'
  | 'liquidity_sweep'
  | 'market_structure_shift'
  | 'momentum'
  | 'reversal';

export interface ScreenshotCandle {
  open: number;
  high: number;
  low: number;
  close: number;
}

export interface SetupChartEvidence {
  timeframe?: unknown;
  visiblePriceRange?: unknown;
  swingHighs?: unknown;
  swingLows?: unknown;
  recentCandleRanges?: unknown;
  recentCandles?: unknown;
}

export interface ScreenshotSetupCandidate {
  type: ScreenshotSetupType;
  direction: SetupDirection;
  referenceLevel: number | null;
  timeframe: string;
  requiresTimeframeAgreement: boolean;
}

export interface ScreenshotSetupRejection {
  type: ScreenshotSetupType;
  reason: string;
}

export interface ScreenshotSetupEvaluation {
  candidates: ScreenshotSetupCandidate[];
  rejections: ScreenshotSetupRejection[];
}

function positiveNumber(value: unknown): number | null {
  const parsed = typeof value === 'number' ? value : Number(String(value ?? '').replace(/,/g, '').trim());
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function numericArray(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  return value.map(positiveNumber).filter((item): item is number => item !== null);
}

function boundsOf(chart: SetupChartEvidence): { low: number; high: number } | null {
  if (!chart.visiblePriceRange || typeof chart.visiblePriceRange !== 'object') return null;
  const range = chart.visiblePriceRange as { low?: unknown; high?: unknown };
  const low = positiveNumber(range.low);
  const high = positiveNumber(range.high);
  return low !== null && high !== null && low <= high ? { low, high } : null;
}

function visibleLevels(chart: SetupChartEvidence, type: 'swingHighs' | 'swingLows'): number[] {
  const bounds = boundsOf(chart);
  if (!bounds) return [];
  return numericArray(chart[type]).filter((level) => level >= bounds.low && level <= bounds.high);
}

function averageEntryRange(chart: SetupChartEvidence): number | null {
  const ranges = numericArray(chart.recentCandleRanges).slice(-20);
  if (ranges.length < 6) return null;
  const baseline = ranges.slice(0, -3);
  const average = baseline.reduce((sum, range) => sum + range, 0) / baseline.length;
  return Number.isFinite(average) && average > 0 ? average : null;
}

function validCandles(chart: SetupChartEvidence): ScreenshotCandle[] {
  if (!Array.isArray(chart.recentCandles)) return [];
  const bounds = boundsOf(chart);
  if (!bounds) return [];
  const candles = chart.recentCandles.slice(-6).map((value): ScreenshotCandle | null => {
    if (!value || typeof value !== 'object') return null;
    const candle = value as Record<string, unknown>;
    const open = positiveNumber(candle.open);
    const high = positiveNumber(candle.high);
    const low = positiveNumber(candle.low);
    const close = positiveNumber(candle.close);
    if (open === null || high === null || low === null || close === null) return null;
    if (low > Math.min(open, close) || high < Math.max(open, close)) return null;
    if (low < bounds.low || high > bounds.high) return null;
    return { open, high, low, close };
  });
  if (candles.length < 3 || candles.some((candle) => candle === null)) return [];
  const ranges = numericArray(chart.recentCandleRanges).slice(-candles.length);
  if (ranges.length !== candles.length) return [];
  return candles.filter((candle): candle is ScreenshotCandle => candle !== null).filter((candle, index) => {
    const measuredRange = candle.high - candle.low;
    const tolerance = Math.max(measuredRange * 0.1, 10 ** -symbolPrecisionForCandle(measuredRange));
    return Math.abs(measuredRange - ranges[index]) <= tolerance;
  });
}

function symbolPrecisionForCandle(value: number): number {
  return value < 0.1 ? 5 : 2;
}

function strictStructureBias(chart: SetupChartEvidence): SetupDirection | null {
  const highs = visibleLevels(chart, 'swingHighs');
  const lows = visibleLevels(chart, 'swingLows');
  if (highs.length < 2 || lows.length < 2) return null;
  const higherHighs = highs[highs.length - 1] > highs[highs.length - 2];
  const lowerHighs = highs[highs.length - 1] < highs[highs.length - 2];
  const higherLows = lows[lows.length - 1] > lows[lows.length - 2];
  const lowerLows = lows[lows.length - 1] < lows[lows.length - 2];
  if (higherHighs && higherLows) return 'BUY';
  if (lowerHighs && lowerLows) return 'SELL';
  return null;
}

function nearestLevel(levels: number[], price: number, side: 'below' | 'above'): number | null {
  const candidates = levels.filter((level) => side === 'below' ? level < price : level > price);
  if (!candidates.length) return null;
  return side === 'below' ? Math.max(...candidates) : Math.min(...candidates);
}

function addCandidate(
  candidates: ScreenshotSetupCandidate[],
  type: ScreenshotSetupType,
  direction: SetupDirection,
  referenceLevel: number | null,
  timeframe: string,
  requiresTimeframeAgreement = false,
): void {
  if (candidates.some((candidate) => candidate.type === type && candidate.direction === direction
      && candidate.referenceLevel === referenceLevel && candidate.timeframe === timeframe)) return;
  candidates.push({ type, direction, referenceLevel, timeframe, requiresTimeframeAgreement });
}

function candleBody(candle: ScreenshotCandle): number {
  return Math.abs(candle.close - candle.open);
}

function lowerWick(candle: ScreenshotCandle): number {
  return Math.min(candle.open, candle.close) - candle.low;
}

function upperWick(candle: ScreenshotCandle): number {
  return candle.high - Math.max(candle.open, candle.close);
}

function isBullish(candle: ScreenshotCandle): boolean {
  return candle.close > candle.open;
}

function isBearish(candle: ScreenshotCandle): boolean {
  return candle.close < candle.open;
}

export function evaluateScreenshotSetups(
  charts: SetupChartEvidence[],
  price: number,
): ScreenshotSetupEvaluation {
  const candidates: ScreenshotSetupCandidate[] = [];
  const rejections: ScreenshotSetupRejection[] = [];
  if (!charts.length || !Number.isFinite(price) || price <= 0) {
    return { candidates, rejections: [{ type: 'trend_continuation', reason: 'A readable screenshot price and timeframe are required.' }] };
  }

  const orderedCharts = [...charts];
  const entryChart = orderedCharts[orderedCharts.length - 1];
  const entryTimeframe = String(entryChart.timeframe || '');
  const higherBiases = orderedCharts.map(strictStructureBias);
  const alignedBias = higherBiases.length === 1
    ? higherBiases[0]
    : higherBiases[0] && higherBiases.every((bias) => bias === higherBiases[0]) ? higherBiases[0] : null;
  if (alignedBias) {
    const reference = nearestLevel(
      visibleLevels(entryChart, alignedBias === 'BUY' ? 'swingLows' : 'swingHighs'),
      price,
      alignedBias === 'BUY' ? 'below' : 'above',
    );
    addCandidate(candidates, 'trend_continuation', alignedBias, reference, entryTimeframe, orderedCharts.length > 1);
  } else {
    rejections.push({ type: 'trend_continuation', reason: 'Higher and entry swing structure do not confirm the same higher-high/higher-low or lower-high/lower-low direction.' });
  }

  const averageRange = averageEntryRange(entryChart);
  const candles = validCandles(entryChart);
  if (averageRange === null || candles.length < 3) {
    for (const type of ['support_resistance_rejection', 'pullback', 'breakout_retest', 'liquidity_sweep', 'market_structure_shift', 'momentum', 'reversal'] as const) {
      rejections.push({ type, reason: 'Recent entry candles are not readable as validated OHLC evidence.' });
    }
    return { candidates, rejections };
  }

  const last = candles[candles.length - 1];
  const previous = candles[candles.length - 2];
  const prior = candles[candles.length - 3];
  const lows = visibleLevels(entryChart, 'swingLows');
  const highs = visibleLevels(entryChart, 'swingHighs');
  const support = nearestLevel(lows, price, 'below');
  const resistance = nearestLevel(highs, price, 'above');
  const nearLevel = (level: number | null) => level !== null && Math.abs(price - level) <= averageRange * 2;

  const rejectionAtSupport = nearLevel(support) && last.low <= (support as number) + averageRange * 0.25
    && last.close > (support as number) && isBullish(last)
    && lowerWick(last) >= Math.max(candleBody(last) * 1.2, averageRange * 0.1);
  if (rejectionAtSupport) addCandidate(candidates, 'support_resistance_rejection', 'BUY', support, entryTimeframe);

  const rejectionAtResistance = nearLevel(resistance) && last.high >= (resistance as number) - averageRange * 0.25
    && last.close < (resistance as number) && isBearish(last)
    && upperWick(last) >= Math.max(candleBody(last) * 1.2, averageRange * 0.1);
  if (rejectionAtResistance) addCandidate(candidates, 'support_resistance_rejection', 'SELL', resistance, entryTimeframe);
  if (!rejectionAtSupport && !rejectionAtResistance) {
    rejections.push({ type: 'support_resistance_rejection', reason: 'No recent candle rejection is confirmed at a visible support or resistance swing.' });
  }

  const pullbackBuyLevel = lows.filter((level) => level < price).sort((a, b) => b - a)[0] ?? null;
  const pullbackSellLevel = highs.filter((level) => level > price).sort((a, b) => a - b)[0] ?? null;
  const pullbackBuy = nearLevel(pullbackBuyLevel) && isBearish(previous) && isBullish(last)
    && last.close > previous.high && last.low <= (pullbackBuyLevel as number) + averageRange * 0.5;
  const pullbackSell = nearLevel(pullbackSellLevel) && isBullish(previous) && isBearish(last)
    && last.close < previous.low && last.high >= (pullbackSellLevel as number) - averageRange * 0.5;
  if (pullbackBuy) addCandidate(candidates, 'pullback', 'BUY', pullbackBuyLevel, entryTimeframe);
  if (pullbackSell) addCandidate(candidates, 'pullback', 'SELL', pullbackSellLevel, entryTimeframe);
  if (!pullbackBuy && !pullbackSell) {
    rejections.push({ type: 'pullback', reason: 'No pullback to a visible swing has a directional entry candle confirmation.' });
  }

  const breakoutBuyLevel = highs.filter((level) => level < price).sort((a, b) => b - a)[0] ?? null;
  const breakoutSellLevel = lows.filter((level) => level > price).sort((a, b) => a - b)[0] ?? null;
  const breakoutRetestBuy = breakoutBuyLevel !== null && previous.close > breakoutBuyLevel
    && last.low <= breakoutBuyLevel + averageRange * 0.25 && last.close > breakoutBuyLevel;
  const breakoutRetestSell = breakoutSellLevel !== null && previous.close < breakoutSellLevel
    && last.high >= breakoutSellLevel - averageRange * 0.25 && last.close < breakoutSellLevel;
  if (breakoutRetestBuy) addCandidate(candidates, 'breakout_retest', 'BUY', breakoutBuyLevel, entryTimeframe);
  if (breakoutRetestSell) addCandidate(candidates, 'breakout_retest', 'SELL', breakoutSellLevel, entryTimeframe);
  if (!breakoutRetestBuy && !breakoutRetestSell) {
    rejections.push({ type: 'breakout_retest', reason: 'No break-and-retest sequence is confirmed around a visible swing.' });
  }

  const sweepBuyLevel = lows.find((level) => last.low < level && last.close > level && isBullish(last)) ?? null;
  const sweepSellLevel = highs.find((level) => last.high > level && last.close < level && isBearish(last)) ?? null;
  if (sweepBuyLevel !== null) addCandidate(candidates, 'liquidity_sweep', 'BUY', sweepBuyLevel, entryTimeframe);
  if (sweepSellLevel !== null) addCandidate(candidates, 'liquidity_sweep', 'SELL', sweepSellLevel, entryTimeframe);
  if (sweepBuyLevel === null && sweepSellLevel === null) {
    rejections.push({ type: 'liquidity_sweep', reason: 'No candle wick sweeps a visible swing and closes back across that level.' });
  }

  const shiftBuyLevel = highs.find((level) => previous.close <= level && last.close > level && isBullish(last)) ?? null;
  const shiftSellLevel = lows.find((level) => previous.close >= level && last.close < level && isBearish(last)) ?? null;
  if (shiftBuyLevel !== null) addCandidate(candidates, 'market_structure_shift', 'BUY', shiftBuyLevel, entryTimeframe);
  if (shiftSellLevel !== null) addCandidate(candidates, 'market_structure_shift', 'SELL', shiftSellLevel, entryTimeframe);
  if (shiftBuyLevel === null && shiftSellLevel === null) {
    rejections.push({ type: 'market_structure_shift', reason: 'No recent close breaks a visible opposing swing level.' });
  }

  const momentumCandles = candles.slice(-3);
  const momentumBuy = momentumCandles.every(isBullish)
    && momentumCandles[2].close > momentumCandles[1].close
    && momentumCandles[1].close > momentumCandles[0].close
    && momentumCandles.reduce((sum, candle) => sum + candleBody(candle), 0) >= averageRange * 1.5;
  const momentumSell = momentumCandles.every(isBearish)
    && momentumCandles[2].close < momentumCandles[1].close
    && momentumCandles[1].close < momentumCandles[0].close
    && momentumCandles.reduce((sum, candle) => sum + candleBody(candle), 0) >= averageRange * 1.5;
  if (momentumBuy) addCandidate(candidates, 'momentum', 'BUY', support, entryTimeframe);
  if (momentumSell) addCandidate(candidates, 'momentum', 'SELL', resistance, entryTimeframe);
  if (!momentumBuy && !momentumSell) {
    rejections.push({ type: 'momentum', reason: 'The last three validated candles do not show rising or falling closes with directional bodies.' });
  }

  const reversalBuyLevel = lows.filter(nearLevel).find((level) => previous.close < previous.open
    && last.close > last.open && last.close > previous.open && last.low <= level + averageRange * 0.25) ?? null;
  const reversalSellLevel = highs.filter(nearLevel).find((level) => previous.close > previous.open
    && last.close < last.open && last.close < previous.open && last.high >= level - averageRange * 0.25) ?? null;
  if (reversalBuyLevel !== null) addCandidate(candidates, 'reversal', 'BUY', reversalBuyLevel, entryTimeframe);
  if (reversalSellLevel !== null) addCandidate(candidates, 'reversal', 'SELL', reversalSellLevel, entryTimeframe);
  if (reversalBuyLevel === null && reversalSellLevel === null) {
    rejections.push({ type: 'reversal', reason: 'No engulfing directional turn is confirmed at a nearby visible swing.' });
  }

  return { candidates, rejections };
}
