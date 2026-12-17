import type { CandleEvidence, ChartEvidence, KeyLevelEvidence, KeyLevelType, ScreenshotEvidence, SwingPointEvidence, SwingType } from './chart-evidence-schema.js';

const TIMEFRAME_PATTERN = /^(?:1|2|3|4|5|6|8|10|12|15|20|30|45|60)M$|^(?:1|2|3|4|6|8|12)H$|^(?:1|2|3)D$|^1W$|^1MO$/;
const KEY_LEVEL_TYPES = new Set<KeyLevelType>(['SUPPORT', 'RESISTANCE', 'OTHER']);
const SWING_TYPES = new Set<SwingType>(['HIGH', 'LOW']);
const SAFE_SOURCES = new Set(['PRICE_AXIS', 'LAST_PRICE_MARKER', 'CANDLE']);
const BROKER_NAMES = [
  'PEPPERSTONE', 'PEPPER', 'ICMARKETS', 'ICMARKET', 'FOREXCOM', 'THINKMARKETS', 'EIGHTCAP',
  'FPMARKETS', 'CAPITALCOM', 'TRADINGVIEW', 'OANDA', 'FXCM', 'EXNESS', 'XM', 'CMC', 'IG',
].sort((first, second) => second.length - first.length);
const SYMBOL_ALIASES: Record<string, string> = {
  GOLD: 'XAUUSD', GOLDSPOT: 'XAUUSD', GOLDUSD: 'XAUUSD', GOLDSPOTUSD: 'XAUUSD',
  GOLDSPOTUSDOLLAR: 'XAUUSD', XAU: 'XAUUSD', XAUUSD: 'XAUUSD', XAUUSDSPOT: 'XAUUSD',
  SILVER: 'XAGUSD', SILVERUSD: 'XAGUSD', SILVERSPOTUSD: 'XAGUSD', XAG: 'XAGUSD', XAGUSD: 'XAGUSD',
  BITCOIN: 'BTCUSD', BITCOINUSD: 'BTCUSD', BTC: 'BTCUSD', BTCUSD: 'BTCUSD',
  NAS100: 'NAS100', NASDAQ100: 'NAS100', USTEC: 'NAS100', NDX: 'NAS100',
  GBPJPY: 'GBPJPY',
};
const PRICE_DEDUPE_RATIO = 0.001;

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function safeText(value: unknown, maximum = 240): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim().slice(0, maximum);
  return text || null;
}

function normalizePrice(value: unknown): number | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  const price = Number(String(value).replace(/,/g, '').trim());
  return Number.isFinite(price) && price > 0 ? price : null;
}

function stripBrokerName(value: string): string {
  let symbol = value.toUpperCase().replace(/[^A-Z0-9]/g, '');
  for (const broker of BROKER_NAMES) {
    const brokerIndex = symbol.indexOf(broker);
    if (brokerIndex === 0) symbol = symbol.slice(broker.length);
    else if (brokerIndex > 0) symbol = symbol.slice(0, brokerIndex);
  }
  return symbol.replace(/(?:\d{1,2}(?:MO|M|H|D|W))$/i, '');
}

function normalizeInstrument(value: unknown): string | null {
  const label = safeText(value, 80);
  if (!label) return null;
  const symbol = stripBrokerName(label);
  if (!symbol) return null;
  if (SYMBOL_ALIASES[symbol]) return SYMBOL_ALIASES[symbol];
  return /^[A-Z]{6}$/.test(symbol) || /^[A-Z]{2,8}\d{1,4}$/.test(symbol) ? symbol : null;
}

function normalizeTimeframe(value: unknown): string | null {
  let timeframe = safeText(value, 16)?.toUpperCase().replace(/\s+/g, '') || null;
  if (!timeframe) return null;
  const platformFormat = timeframe.match(/^(M|H|D|W)(\d{1,2})$/);
  if (platformFormat) timeframe = `${platformFormat[2]}${platformFormat[1]}`;
  if (timeframe === 'MN1') timeframe = '1MO';
  if (timeframe === 'D1') timeframe = '1D';
  if (timeframe === 'W1') timeframe = '1W';
  return TIMEFRAME_PATTERN.test(timeframe) ? timeframe : null;
}

function normalizeChartTime(value: unknown): string | null {
  const text = safeText(value, 80);
  if (!text) return null;
  const date = new Date(text);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function normalizeKeyLevelType(value: unknown): KeyLevelType | null {
  const type = String(value || '').trim().toUpperCase();
  return KEY_LEVEL_TYPES.has(type as KeyLevelType) ? type as KeyLevelType : null;
}

function deduplicateKeyLevels(levels: KeyLevelEvidence[]): KeyLevelEvidence[] {
  const unique: KeyLevelEvidence[] = [];
  for (const level of levels) {
    const nearby = unique.find(existing => Math.abs(existing.price - level.price) <= Math.max(existing.price, level.price) * PRICE_DEDUPE_RATIO);
    if (!nearby) unique.push({ ...level });
    else if (nearby.type !== level.type) nearby.type = 'OTHER';
  }
  return unique;
}

function normalizeChart(value: unknown, image: 1 | 2, issues: string[]): ChartEvidence {
  const chart = asRecord(value);
  const instrument = normalizeInstrument(chart.symbol ?? chart.instrument);
  const timeframe = normalizeTimeframe(chart.timeframe);
  const chartTime = normalizeChartTime(chart.chart_time);
  if (!instrument) issues.push(`Image ${image}: instrument is missing, unreadable, or not recognized.`);
  if (!timeframe) issues.push(`Image ${image}: timeframe is missing, unreadable, or invalid.`);

  const priceSource = String(chart.current_price_source || '').toUpperCase();
  const currentPrice = SAFE_SOURCES.has(priceSource) ? normalizePrice(chart.current_price ?? chart.last_price) : null;
  if (currentPrice === null) issues.push(`Image ${image}: last price is unreadable or its source is not allowed.`);

  const visibleHigh = normalizePrice(chart.visible_high);
  const visibleLow = normalizePrice(chart.visible_low);
  if (visibleHigh === null || visibleLow === null || visibleLow >= visibleHigh) issues.push(`Image ${image}: visible chart range is missing or conflicting.`);

  const swingPoints: SwingPointEvidence[] = [];
  if (Array.isArray(chart.swing_points)) {
    for (const rawPoint of chart.swing_points.slice(0, 20)) {
      const point = asRecord(rawPoint);
      const price = normalizePrice(point.price);
      const type = String(point.type || '').toUpperCase() as SwingType;
      if (price === null || !SWING_TYPES.has(type) || !SAFE_SOURCES.has(String(point.source || '').toUpperCase())) continue;
      if (visibleHigh !== null && visibleLow !== null && (price < visibleLow || price > visibleHigh)) continue;
      swingPoints.push({ price, type, time: normalizeChartTime(point.time) });
    }
  }

  const keyLevels: KeyLevelEvidence[] = [];
  if (Array.isArray(chart.key_levels)) {
    for (const rawLevel of chart.key_levels.slice(0, 30)) {
      const level = asRecord(rawLevel);
      const price = normalizePrice(level.price);
      const type = normalizeKeyLevelType(level.type);
      const source = String(level.source || '').toUpperCase();
      if (price === null || !type || !SAFE_SOURCES.has(source)) continue;
      if (visibleHigh !== null && visibleLow !== null && (price < visibleLow || price > visibleHigh)) continue;
      keyLevels.push({ price, type, source: source as KeyLevelEvidence['source'] });
    }
  }

  const candles: CandleEvidence[] = [];
  if (Array.isArray(chart.candles)) {
    for (const rawCandle of chart.candles.slice(-30)) {
      const candle = asRecord(rawCandle);
      const open = normalizePrice(candle.open);
      const high = normalizePrice(candle.high);
      const low = normalizePrice(candle.low);
      const close = normalizePrice(candle.close);
      if (open === null || high === null || low === null || close === null || candle.closed !== true || low > Math.min(open, close) || high < Math.max(open, close)) continue;
      candles.push({ time: normalizeChartTime(candle.time), open, high, low, close, closed: true });
    }
  }
  const averageCandleRange = normalizePrice(chart.average_candle_range);
  const recentCandleRanges = Array.isArray(chart.recent_candle_ranges)
    ? chart.recent_candle_ranges.slice(-3).map(normalizePrice).filter((range): range is number => range !== null)
    : [];
  const lastCandleDirection = ['BULLISH', 'BEARISH', 'DOJI'].includes(String(chart.last_candle_direction || '').toUpperCase())
    ? String(chart.last_candle_direction).toUpperCase() as ChartEvidence['lastCandleDirection']
    : null;

  const brokenLevels = Array.isArray(chart.broken_levels)
    ? chart.broken_levels.map(normalizePrice).filter((price): price is number => price !== null && keyLevels.some(level => level.price === price))
    : [];
  const extendedMove = typeof chart.extended_move === 'boolean' ? chart.extended_move : null;

  return {
    image,
    instrument,
    timeframe,
    chartTime,
    currentPrice,
    currentPriceSource: currentPrice === null ? null : priceSource as ChartEvidence['currentPriceSource'],
    visibleHigh,
    visibleLow,
    swingPoints,
    keyLevels: deduplicateKeyLevels(keyLevels),
    candles,
    brokenLevels: [...new Set(brokenLevels)],
    extendedMove,
    averageCandleRange,
    recentCandleRanges,
    lastCandleDirection,
  };
}

export function validateChartEvidence(value: unknown): ScreenshotEvidence {
  const issues: string[] = [];
  const result = asRecord(value);
  const rawCharts = Array.isArray(result.screenshots) ? result.screenshots : [];
  if (rawCharts.length !== 2) issues.push('Gemini did not return evidence for exactly two screenshots.');
  const first = normalizeChart(rawCharts[0], 1, issues);
  const second = normalizeChart(rawCharts[1], 2, issues);

  if (first.instrument && second.instrument && first.instrument !== second.instrument) issues.push('The two screenshots show different instruments.');
  const timeframes = new Set([first.timeframe, second.timeframe]);
  if (!timeframes.has('1H') || !timeframes.has('15M') || first.timeframe === second.timeframe) issues.push('Screenshots must show one 1H chart and one 15M chart.');
  const evidenceWarnings = [first, second].flatMap((chart, index) => {
    const rawChart = asRecord(rawCharts[index]);
    const headerPrice = normalizePrice(rawChart.ohlc_header_price ?? rawChart.header_price);
    if (chart.currentPrice === null || headerPrice === null) return [];
    const discrepancy = Math.abs(headerPrice - chart.currentPrice) / chart.currentPrice;
    return discrepancy > 0.001
      ? [`Image ${index + 1}: right-axis last price differs from the OHLC header by more than 0.1%; the right-axis or last-candle price was used.`]
      : [];
  });
  return { charts: [first, second], validationIssues: [...new Set(issues)], evidenceWarnings, rawGeminiJson: null };
}
