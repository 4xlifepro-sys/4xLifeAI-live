export type ScreenshotChartEvidence = {
  timeframe?: unknown;
  swingHighs?: unknown;
  swingLows?: unknown;
  recentCandleRanges?: unknown;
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
type Chart = { timeframe: string; minutes: number | null; highs: number[]; lows: number[]; ranges: number[]; bias: Bias };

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
    return {
      timeframe: tf.label || 'Unclear',
      minutes: tf.minutes,
      highs,
      lows,
      ranges: numberList(chart.recentCandleRanges),
      bias: biasFromSwings(highs, lows),
    };
  });
  const ordered = [...charts].sort((left, right) => (right.minutes ?? -1) - (left.minutes ?? -1));
  const higher = ordered[0];
  const lower = ordered[ordered.length - 1];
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
    return `${chart.timeframe}: ${highPattern} + ${lowPattern}`;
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
  const conflict = twoDistinctTimeframes && higherBias !== 'RANGE' && lowerBias !== 'RANGE' && higherBias !== lowerBias;
  const tfStatus: ScreenshotDecision['tfStatus'] = aligned ? 'ALIGNED' : conflict ? 'CONFLICT' : 'SINGLE';
  const tfNote = twoDistinctTimeframes
    ? `${higher.timeframe} is ${higherBias.toLowerCase()}, ${lower.timeframe} is ${lowerBias.toLowerCase()}.`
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
    warnings: conflict ? 'The chart timeframes disagree; direction follows the lower timeframe and setup strength is reduced.' : '',
    tfStatus,
    tfNote,
  };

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

  const localEntryLevels = direction === 'BUY'
    ? lowerChart.lows.filter((level) => level < price).sort((a, b) => b - a)
    : lowerChart.highs.filter((level) => level > price).sort((a, b) => a - b);
  const candidateEntry = localEntryLevels[0];
  if (candidateEntry === undefined) {
    result.confidence = Math.min(result.confidence, 24);
    result.waitRule = 'PULLBACK_LEVEL_UNAVAILABLE';
    result.warnings = `${result.warnings} No visible entry swing is available on the lower-timeframe chart.`.trim();
    result.reasoning = `${result.reasoning} No visible pullback/bounce level was found.`;
    return result;
  }


  const entry = Math.abs(price - candidateEntry) <= typicalRange * 0.25 ? price : candidateEntry;
  const entryType = entry === price ? `IMMEDIATE ${direction}` : `${direction} LIMIT`;
  const stopDirection = direction === 'BUY' ? -1 : 1;
  const structureStop = candidateEntry + stopDirection * typicalRange;
  const averageRange = lowerChart.ranges.reduce((sum, range) => sum + range / lowerChart.ranges.length, 0);
  const scale = 10 ** digits;
  const toTicks = (value: number) => Math.round(Number(value.toFixed(digits)) * scale);
  const entryTicks = toTicks(entry);
  const structureStopTicks = toTicks(structureStop);
  const minimumRiskTicks = 1.5 * averageRange * scale;
  const floorTicks = Math.ceil(minimumRiskTicks - Number.EPSILON * minimumRiskTicks * 4);
  const widened = (structureStopTicks - entryTicks) * stopDirection < floorTicks;
  const stopTicks = widened ? entryTicks + stopDirection * floorTicks : structureStopTicks;
  const stopWarning = widened ? 'Stop was widened to the minimum safe distance.' : '';
  if (!Number.isSafeInteger(stopTicks) || stopTicks <= 0 || (stopTicks - entryTicks) * stopDirection <= 0) {
    result.confidence = Math.min(result.confidence, 25);
    result.waitRule = 'INVALID_STOP';
    result.warnings = `${result.warnings} No valid stop price is available at the required distance.`.trim();
    return result;
  }
  if (stopWarning) result.warnings = `${result.warnings} ${stopWarning}`.trim();
  const targetCandidates = direction === 'BUY'
    ? allHighs.filter((level) => level > Math.max(entry, price)).sort((a, b) => a - b)
    : allLows.filter((level) => level < Math.min(entry, price)).sort((a, b) => b - a);
  const targets = targetCandidates.slice(0, 3);
  const target = targets[0];
  const riskTicks = Math.abs(entryTicks - stopTicks);
  const targetRatio = (level: number) => (toTicks(level) - entryTicks) * -stopDirection / riskTicks;
  const formatRatio = (ratio: number) => `1:${ratio.toFixed(2)}`;
  const rr = target === undefined ? 0 : targetRatio(target);
  result.entryType = entryType;
  result.limitExpiryTimeframe = lowerChart.timeframe;
  result.entry = (entryTicks / scale).toFixed(digits);
  result.stopLoss = (stopTicks / scale).toFixed(digits);
  result.tp1 = target === undefined ? 'N/A' : target.toFixed(digits);
  result.tp2 = targets[1] === undefined ? 'N/A' : targets[1].toFixed(digits);
  result.tp3 = targets[2] === undefined ? 'N/A' : targets[2].toFixed(digits);
  result.riskReward = target === undefined ? 'N/A' : formatRatio(rr);
  if (targets[1] !== undefined) result.tp2RiskReward = formatRatio(targetRatio(targets[1]));
  if (targets[2] !== undefined) result.tp3RiskReward = formatRatio(targetRatio(targets[2]));
  if (target === undefined || rr < 1.5) {
    result.confidence = Math.min(result.confidence, 25);
    result.waitRule = target === undefined ? 'NO_VISIBLE_TARGET' : 'TARGET_RR_BELOW_1_5';
    result.warnings = `${result.warnings} Directional bias only: the nearest visible target does not provide 1.5R from a stop beyond the pullback swing. Do not publish or execute this plan.`.trim();
    result.reasoning = `${result.reasoning} The displayed structure levels are tentative; no executable plan was approved and no nearer obstacle was skipped.`;
    return result;
  }

  result.status = 'PLANNED';
  result.waitRule = 'NONE';
  result.confidence = Math.min(80, (aligned ? 35 : 22) + 15 + (rr >= 2 ? 20 : 15) + (entryType.startsWith('IMMEDIATE') ? 10 : 5));
  result.reasoning = `${directionalChart.timeframe} ${directionalChart.bias.toLowerCase()} swing structure. ${direction === 'BUY' ? 'The plan buys a pullback to visible support' : 'The plan sells a bounce to visible resistance'}; the stop is beyond that swing and TP1 is the nearest visible opposing level.`;
  if (conflict) result.warnings = `The higher- and lower-timeframe structures conflict; direction follows the higher-timeframe bias and setup strength is reduced. ${stopWarning}`.trim();
  return result;
}
