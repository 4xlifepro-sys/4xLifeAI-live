import type { Candle, Side, Trade } from '../domain';

export function bidEntryPrice(bid: number, side: Side, spread: number): number {
  return side === 'buy' ? bid + spread : bid;
}

export function bidExitPrice(bid: number, side: Side, spread: number): number {
  return side === 'sell' ? bid + spread : bid;
}

export function bidFloatingPnl(trade: Trade, bid: number, spread: number): number {
  if (trade.status !== 'open' || trade.remainingLots <= 0) return 0;
  const direction = trade.side === 'buy' ? 1 : -1;
  return trade.realizedPnl + (bidExitPrice(bid, trade.side, spread) - trade.entryPrice) * direction * trade.remainingLots * trade.contractSize;
}

export function processBidCandle(trades: Trade[], candle: Candle): Trade[] {
  if (candle.spread === undefined || !Number.isFinite(candle.spread) || candle.spread < 0) throw new Error('Candle spread is unavailable.');
  const spread = candle.spread;
  const updated = trades.map(trade => {
    if (trade.status === 'pending') {
      const offset = trade.side === 'buy' ? spread : 0;
      const open = candle.open + offset;
      const high = candle.high + offset;
      const low = candle.low + offset;
      const order = trade.orderPrice ?? trade.entryPrice;
      const triggered = trade.orderKind === 'limit'
        ? (trade.side === 'buy' ? low <= order : high >= order)
        : (trade.side === 'buy' ? high >= order : low <= order);
      if (!triggered) return trade;
      const entryPrice = trade.orderKind === 'limit'
        ? (trade.side === 'buy' ? Math.min(order, open) : Math.max(order, open))
        : (trade.side === 'buy' ? Math.max(order, open) : Math.min(order, open));
      return { ...trade, status: 'open' as const, openedAt: candle.time, entryPrice, initialRisk: trade.stopLoss === undefined ? undefined : Math.abs(entryPrice - trade.stopLoss) };
    }
    if (trade.status !== 'open' || candle.time <= trade.openedAt) return trade;
    const offset = trade.side === 'sell' ? spread : 0;
    const open = candle.open + offset;
    const high = candle.high + offset;
    const low = candle.low + offset;
    const stopHit = trade.stopLoss !== undefined && (trade.side === 'buy' ? low <= trade.stopLoss : high >= trade.stopLoss);
    const targetHit = trade.takeProfit !== undefined && (trade.side === 'buy' ? high >= trade.takeProfit : low <= trade.takeProfit);
    if (stopHit || targetHit) {
      const level = stopHit ? trade.stopLoss! : trade.takeProfit!;
      const exitPrice = stopHit
        ? (trade.side === 'buy' ? Math.min(level, open) : Math.max(level, open))
        : (trade.side === 'buy' ? Math.max(level, open) : Math.min(level, open));
      const direction = trade.side === 'buy' ? 1 : -1;
      const pnl = trade.realizedPnl + (exitPrice - trade.entryPrice) * direction * trade.remainingLots * trade.contractSize;
      return { ...trade, status: 'closed' as const, closedAt: candle.time, exitPrice, pnl, remainingLots: 0 };
    }
    if (trade.trailingDistance && trade.trailingDistance > 0) {
      const close = candle.close + offset;
      const stopLoss = trade.side === 'buy' ? Math.max(trade.stopLoss ?? -Infinity, close - trade.trailingDistance) : Math.min(trade.stopLoss ?? Infinity, close + trade.trailingDistance);
      if (stopLoss !== trade.stopLoss) return { ...trade, stopLoss };
    }
    return trade;
  });
  return updated.some((trade, index) => trade !== trades[index]) ? updated : trades;
}
