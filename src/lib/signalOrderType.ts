export type SignalOrderType = 'BUY' | 'SELL' | 'BUY LIMIT' | 'SELL LIMIT';

export function signalOrderType(direction: unknown, reason: unknown): SignalOrderType | null {
  const side = String(direction ?? '').toUpperCase();
  const normalizedSide = side === 'LONG' ? 'BUY' : side === 'SHORT' ? 'SELL' : side;
  if (normalizedSide !== 'BUY' && normalizedSide !== 'SELL') return null;
  const text = String(reason ?? '');
  const pending = text.match(/^(BUY LIMIT|SELL LIMIT) planned, not active until price reaches entry;/i)?.[1].toUpperCase();
  if (pending === `${normalizedSide} LIMIT`) return pending as SignalOrderType;
  const immediate = text.match(/^(BUY|SELL) immediate entry;/i)?.[1].toUpperCase();
  return immediate === normalizedSide ? normalizedSide : null;
}
