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
