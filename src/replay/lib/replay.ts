import type { Candle, Side, Trade } from '../domain';

const fillEntry = (price: number, side: Side, spread: number, slippage: number) => price + (side === 'buy' ? 1 : -1) * (spread / 2 + slippage);
const fillExit = (price: number, side: Side, spread: number, slippage: number) => price - (side === 'buy' ? 1 : -1) * (spread / 2 + slippage);

export function minutePrice(candle: Candle, progress: number): number {
  const points = [candle.open, candle.high, candle.low, candle.close];
  const position = Math.max(0, Math.min(1, progress)) * 3;
  const index = Math.min(2, Math.floor(position));
  return points[index] + (points[index + 1] - points[index]) * (position - index);
}

export function partialMinute(candle: Candle, progress: number): Candle {
  const bounded = Math.max(0, Math.min(1, progress));
  const price = minutePrice(candle, bounded);
  const visited = [candle.open, price];
  if (bounded >= 1 / 3) visited.push(candle.high);
  if (bounded >= 2 / 3) visited.push(candle.low);
  return { time: candle.time, open: candle.open, high: Math.max(...visited), low: Math.min(...visited), close: price, volume: bounded === 1 ? candle.volume : 0 };
}

function triggerPrice(start: number, end: number, level: number, above: boolean): number | undefined {
  if (above ? start >= level : start <= level) return start;
  if (above ? end >= level : end <= level) return level;
  return undefined;
}

export function processPriceMovement(trades: Trade[], from: number, to: number, time: number, spread: number, slippage: number): Trade[] {
  const result = trades.map(original => {
    if (original.status === 'closed' || time < original.openedAt) return original;
    let trade = original;
    let start = from;
    if (trade.status === 'pending') {
      const order = trade.orderPrice ?? trade.entryPrice;
      const above = trade.orderKind === 'stop' ? trade.side === 'buy' : trade.side === 'sell';
      const triggered = triggerPrice(start, to, order, above);
      if (triggered === undefined) return original;
      const entryPrice = fillEntry(triggered, trade.side, spread, slippage);
      trade = { ...trade, status: 'open', openedAt: time, entryPrice, initialRisk: trade.stopLoss === undefined ? undefined : Math.abs(entryPrice - trade.stopLoss) };
      start = triggered;
    }
    const stop = trade.stopLoss === undefined ? undefined : triggerPrice(start, to, trade.stopLoss, trade.side === 'sell');
    const target = trade.takeProfit === undefined ? undefined : triggerPrice(start, to, trade.takeProfit, trade.side === 'buy');
    const stopFirst = stop !== undefined && (target === undefined || Math.abs(stop - start) <= Math.abs(target - start));
    const hit = stopFirst ? stop : target;
    if (hit !== undefined) {
      const exitPrice = fillExit(hit, trade.side, spread, slippage);
      const direction = trade.side === 'buy' ? 1 : -1;
      const pnl = trade.realizedPnl + (exitPrice - trade.entryPrice) * direction * trade.remainingLots * trade.contractSize;
      return { ...trade, status: 'closed' as const, closedAt: time, exitPrice, pnl, remainingLots: 0 };
    }
    if (trade.trailingDistance && trade.trailingDistance > 0) {
      const stopLoss = trade.side === 'buy' ? Math.max(trade.stopLoss ?? -Infinity, to - trade.trailingDistance) : Math.min(trade.stopLoss ?? Infinity, to + trade.trailingDistance);
      if (stopLoss !== trade.stopLoss) return { ...trade, stopLoss };
    }
    return trade;
  });
  return result.some((trade, index) => trade !== trades[index]) ? result : trades;
}

export function advanceMinuteTrades(trades: Trade[], candle: Candle, start: number, end: number, spread: number, slippage: number): Trade[] {
  const boundaries = [1 / 3, 2 / 3, 1].filter(point => point > start && point < end);
  let previous = start;
  let result = trades;
  for (const point of [...boundaries, end]) {
    result = processPriceMovement(result, minutePrice(candle, previous), minutePrice(candle, point), candle.time, spread, slippage);
    previous = point;
  }
  return result;
}

export function missingMinutes(previous: number, next: number): { start: number; end: number } | null {
  let start: number | undefined;
  let end: number | undefined;
  for (let time = previous + 60; time < next;) {
    const date = new Date(time * 1000);
    const day = date.getUTCDay();
    if (day === 0 || day === 6) {
      const nextDay = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1) / 1000;
      time = Math.min(next, nextDay);
    } else {
      start ??= time;
      const nextDay = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1) / 1000;
      const dayEnd = Math.min(next, nextDay);
      end = time + Math.floor((dayEnd - 1 - time) / 60) * 60;
      time = dayEnd;
    }
  }
  return start === undefined || end === undefined ? null : { start, end };
}

export function replayBucket(time: number, timeframe: string): number {
  const date = new Date(time * 1000);
  if (timeframe === 'MN') return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1) / 1000;
  if (timeframe === 'W1') return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() - (date.getUTCDay() + 6) % 7) / 1000;
  if (timeframe === 'D1') return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) / 1000;
  const seconds: Record<string, number> = { M1: 60, M5: 300, M15: 900, M30: 1800, H1: 3600, H4: 14400 };
  const duration = seconds[timeframe] ?? 60;
  return Math.floor(time / duration) * duration;
}
