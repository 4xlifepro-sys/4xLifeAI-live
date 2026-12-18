export type AnalyzerDecision = 'BUY' | 'SELL' | 'NO_TRADE';
export type AnalyzerOrderType = 'market' | 'buy_limit' | 'sell_limit' | null;

export function formatSignalPrice(symbol: string | null, value: number | null | undefined): string | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const normalizedSymbol = String(symbol || '').toUpperCase();
  if (normalizedSymbol === 'XAUUSD') return value.toFixed(2);
  if (/^[A-Z]{3}JPY$/.test(normalizedSymbol)) return value.toFixed(3);
  if (/^[A-Z]{6}$/.test(normalizedSymbol)) return value.toFixed(5);
  return Number(value.toPrecision(8)).toLocaleString('en-US', { maximumFractionDigits: 8 });
}

export function formatLegacyAnalyzerPrice(value: unknown, symbol: string): string {
  if (typeof value !== 'number' && typeof value !== 'string') return 'Price unavailable';
  const raw = String(value).trim();
  if (!/^\d+(?:\.\d+)?$/.test(raw)) return 'Price unavailable';
  const price = Number(raw);
  if (!Number.isFinite(price) || price <= 0) return 'Price unavailable';
  const normalized = String(symbol || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const canonical = ['GOLD', 'GOLDUSD', 'XAU', 'XAUUSDM'].includes(normalized) ? 'XAUUSD' : normalized;
  return formatSignalPrice(canonical, price) || 'Price unavailable';
}

export function getOrderLabel(orderType: AnalyzerOrderType): string | null {
  if (orderType === 'market') return 'Market';
  if (orderType === 'buy_limit') return 'Buy limit';
  if (orderType === 'sell_limit') return 'Sell limit';
  return null;
}

function parseLegacyAnalyzerPrice(value: unknown): number | null {
  const formatted = formatLegacyAnalyzerPrice(value, 'EURUSD');
  if (formatted === 'Price unavailable') return null;
  const price = Number(String(value).replace(/,/g, '').trim());
  return Number.isFinite(price) && price > 0 ? price : null;
}

function parseTimeframe(value: string): { label: string; minutes: number } | null {
  const normalized = value.trim().toUpperCase().replace(/\s+/g, '');
  if (/^(?:NULL|UNREADABLE|UNCLEAR|N\/A|NA|UNKNOWN|NONE)$/.test(normalized)) return null;
  if (normalized === 'D') return { label: '1D', minutes: 1440 };
  if (normalized === 'W') return { label: '1W', minutes: 10080 };
  const match = normalized.match(/^(\d{1,3})(M|H|D|W|MO)?$/);
  if (!match) return null;
  const amount = Number(match[1]);
  const unit = match[2] || 'M';
  const minutes = amount * (unit === 'M' ? 1 : unit === 'H' ? 60 : unit === 'D' ? 1440 : unit === 'W' ? 10080 : 43200);
  if (!Number.isFinite(minutes) || minutes <= 0) return null;
  return { label: `${amount}${unit}`, minutes };
}

export function getLegacyTimeframePair(value: unknown): { higher: string; lower: string | null; display: string } | null {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  const parts = raw.split(/\s*(?:\/|\+|,|;|&|\band\b)\s*/i).filter(Boolean);
  if (parts.length > 2) return null;
  const timeframes = parts.map(parseTimeframe);
  if (timeframes.some(timeframe => timeframe === null)) return null;
  if (timeframes.length === 2 && timeframes[0]!.minutes === timeframes[1]!.minutes) return null;
  const ordered = timeframes.map(timeframe => timeframe!).sort((left, right) => right.minutes - left.minutes);
  return {
    higher: ordered[0].label,
    lower: ordered[1]?.label ?? null,
    display: ordered.map(timeframe => timeframe.label).join(' + '),
  };
}

export function getLegacyWaitTimeframeSummary(trend: string, structure: string, timeframeValue: unknown): string | null {
  const timeframes = getLegacyTimeframePair(timeframeValue);
  if (!timeframes?.lower) return null;
  const bias = String(trend || '').trim().toLowerCase();
  const rawStructure = String(structure || '').trim();
  const entryStructure = rawStructure
    .replace(/^\d{1,3}\s*(?:M|H|D|W|MO)\b\s*/i, '')
    .replace(/^[\s:;,-]+/, '')
    .split(/[:.!?]/, 1)[0]
    .trim()
    .toLowerCase();
  if (!bias || !entryStructure) return null;
  const conciseStructure = entryStructure.length > 72 ? `${entryStructure.slice(0, 69).trimEnd()}…` : entryStructure;
  return `${timeframes.higher} ${bias}, ${timeframes.lower} ${conciseStructure}.`;
}

export function getLegacyPlainEnglish(value: unknown): string {
  const technicalTerms = /active candle\s+c\b|header\s+ocr|focused header|ohlc|crosshair|spread box/i;
  const sentences = String(value || '').split(/(?<=[.!?])\s+/).filter(sentence => sentence && !technicalTerms.test(sentence));
  const cleaned = sentences.join(' ').replace(/\s+/g, ' ').trim();
  return cleaned.length > 180 ? `${cleaned.slice(0, 177).trimEnd()}…` : cleaned;
}

export function getLegacyMainReason(value: unknown): string {
  return getLegacyPlainEnglish(value) || 'The visible chart evidence does not support a trade yet.';
}

export function getLegacyWatchPlan(support: unknown, resistance: unknown, symbol: string): string[] {
  const supportPrice = parseLegacyAnalyzerPrice(support);
  const resistancePrice = parseLegacyAnalyzerPrice(resistance);
  const ideas: string[] = [];
  if (supportPrice !== null) {
    ideas.push(`If price holds above ${formatLegacyAnalyzerPrice(support, symbol)}: possible BUY idea.`);
  }
  if (resistancePrice !== null) {
    ideas.push(`If price rejects near ${formatLegacyAnalyzerPrice(resistance, symbol)}: possible SELL idea.`);
  }
  return ideas.slice(0, 2);
}

export function isLegacyPositionSizeSupported(symbol: string): boolean {
  const normalized = String(symbol || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const canonical = ['GOLD', 'GOLDUSD', 'XAU', 'XAUUSDM'].includes(normalized) ? 'XAUUSD' : normalized;
  return canonical === 'XAUUSD' || ['EURUSD', 'GBPUSD', 'AUDUSD', 'NZDUSD'].includes(canonical);
}

export function getLegacyPositionSizeLots(symbol: string, entryValue: unknown, stopValue: unknown, balanceValue: unknown, riskPercentValue: unknown): number | null {
  if (!isLegacyPositionSizeSupported(symbol)) return null;
  const entry = parseLegacyAnalyzerPrice(entryValue);
  const stop = parseLegacyAnalyzerPrice(stopValue);
  const balance = Number(balanceValue);
  const riskPercent = Number(riskPercentValue);
  if (entry === null || stop === null || entry === stop || !Number.isFinite(balance) || balance <= 0 || !Number.isFinite(riskPercent) || riskPercent <= 0 || riskPercent > 100) return null;
  const normalizedSymbol = String(symbol || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const canonicalSymbol = ['GOLD', 'GOLDUSD', 'XAU', 'XAUUSDM'].includes(normalizedSymbol) ? 'XAUUSD' : normalizedSymbol;
  const riskPerLot = Math.abs(entry - stop) * (canonicalSymbol === 'XAUUSD' ? 100 : 100_000);
  const riskBudget = balance * riskPercent / 100;
  const lots = riskBudget / riskPerLot;
  return Number.isFinite(lots) && lots > 0 ? Number(lots.toFixed(3)) : null;
}

export function isLegacyPublishableTrade(trade: string, entryValue: unknown, stopValue: unknown): boolean {
  const direction = String(trade || '').toUpperCase();
  if (direction !== 'BUY' && direction !== 'SELL') return false;
  const entry = parseLegacyAnalyzerPrice(entryValue);
  const stop = parseLegacyAnalyzerPrice(stopValue);
  if (entry === null || stop === null) return false;
  return direction === 'BUY' ? stop < entry : stop > entry;
}

export function getExpiryLabel(candles: number | null, candleMinutes = 15): string | null {
  if (candles === null || !Number.isFinite(candles) || candles <= 0 || !Number.isFinite(candleMinutes) || candleMinutes <= 0) return null;
  const totalMinutes = candles * candleMinutes;
  if (totalMinutes % 60 === 0) {
    const hours = totalMinutes / 60;
    return `${hours} ${hours === 1 ? 'hour' : 'hours'}`;
  }
  return `${totalMinutes} minutes`;
}

export function getDecisionBadgeLabel(decision: AnalyzerDecision, orderType: AnalyzerOrderType): string {
  if (decision === 'NO_TRADE') return 'NO CLEAN SETUP';
  return orderType === 'buy_limit' || orderType === 'sell_limit' ? `${decision} LIMIT` : decision;
}

export function getTimeframeAlignment(bias: string, structure: string): 'ALIGNED' | 'DISAGREE' | 'UNKNOWN' {
  const normalizedBias = bias.toLowerCase();
  const normalizedStructure = structure.toLowerCase();
  if (normalizedBias !== 'bullish' && normalizedBias !== 'bearish') return 'UNKNOWN';
  if (/\b(bullish|rising|uptrend|higher highs|higher lows)\b/.test(normalizedStructure)) return normalizedBias === 'bullish' ? 'ALIGNED' : 'DISAGREE';
  if (/\b(bearish|falling|downtrend|lower highs|lower lows)\b/.test(normalizedStructure)) return normalizedBias === 'bearish' ? 'ALIGNED' : 'DISAGREE';
  if (/recovering|mixed|ranging|unclear|unavailable|incomplete|high volatility|spike/.test(normalizedStructure)) return 'DISAGREE';
  return 'UNKNOWN';
}

export function hasPublishableLevels(result: {
  decision: AnalyzerDecision;
  entry: number | null;
  stop_loss: number | null;
  take_profits: Array<{ label: string; price: number }>;
}): boolean {
  if (result.decision === 'NO_TRADE' || result.entry === null || result.stop_loss === null) return false;
  return ['TP1', 'TP2', 'TP3'].every(label => result.take_profits.some(target => target.label === label && Number.isFinite(target.price)));
}
