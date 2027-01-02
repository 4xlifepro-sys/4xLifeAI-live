import assert from 'node:assert/strict';
import test from 'node:test';
import type { Candle, Trade } from '../domain';
import { bidEntryPrice, bidExitPrice, bidFloatingPnl, processBidCandle } from './bidAsk';

const candle: Candle = { time: 120, open: 2500, high: 2502, low: 2498, close: 2501, volume: 1, spread: 0.26 };
const trade = (side: 'buy' | 'sell', changes: Partial<Trade> = {}): Trade => ({ id: side, side, status: 'open', orderKind: 'market', openedAt: 60, entryPrice: 2500, lots: 0.1, remainingLots: 0.1, contractSize: 100, realizedPnl: 0, ...changes });
const closeTo = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} != ${expected}`);

test('buy uses Ask to open and Bid to close, with spread applied once', () => {
  const entry = bidEntryPrice(2500, 'buy', 0.26);
  closeTo(entry, 2500.26);
  closeTo(bidExitPrice(2501, 'buy', 0.26), 2501);
  closeTo(bidFloatingPnl(trade('buy', { entryPrice: entry }), 2501, 0.26), 7.4);
  closeTo(bidFloatingPnl(trade('buy', { entryPrice: entry }), 2500, 0.26), -2.6);
});

test('sell uses Bid to open and current Ask to close, with changing spreads', () => {
  closeTo(bidEntryPrice(2500, 'sell', 0.26), 2500);
  closeTo(bidExitPrice(2499, 'sell', 0.35), 2499.35);
  closeTo(bidFloatingPnl(trade('sell'), 2499, 0.35), 6.5);
  closeTo(bidFloatingPnl(trade('sell'), 2500, 0.26), -2.6);
});

test('pending buys use Ask and pending sells use Bid', () => {
  const buyLimit = trade('buy', { status: 'pending', orderKind: 'limit', entryPrice: 2498.2 });
  assert.equal(processBidCandle([buyLimit], candle)[0].status, 'pending');
  const [triggeredBuy] = processBidCandle([buyLimit], { ...candle, spread: 0.1 });
  assert.equal(triggeredBuy.status, 'open');
  closeTo(triggeredBuy.entryPrice, 2498.2);
  const sellLimit = trade('sell', { status: 'pending', orderKind: 'limit', entryPrice: 2502.1 });
  assert.equal(processBidCandle([sellLimit], candle)[0].status, 'pending');
  assert.equal(processBidCandle([sellLimit], { ...candle, high: 2502.2 })[0].status, 'open');
});

test('stops and targets use Bid for buys and Ask for sells', () => {
  const buy = trade('buy', { entryPrice: 2500.26, stopLoss: 2498.5, takeProfit: 2501.5 });
  const [closedBuy] = processBidCandle([buy], candle);
  closeTo(closedBuy.exitPrice!, 2498.5);
  closeTo(closedBuy.pnl!, -17.6);
  const sell = trade('sell', { stopLoss: 2502.2 });
  const [closedSell] = processBidCandle([sell], candle);
  closeTo(closedSell.exitPrice!, 2502.2);
  closeTo(closedSell.pnl!, -22);
  const sellTarget = trade('sell', { takeProfit: 2498.2 });
  assert.equal(processBidCandle([sellTarget], candle)[0].status, 'open');
  assert.equal(processBidCandle([sellTarget], { ...candle, spread: 0.1 })[0].status, 'closed');
});

test('gaps use the corresponding Bid or Ask open and missing spreads fail closed', () => {
  const sell = trade('sell', { stopLoss: 2499.9 });
  const [closed] = processBidCandle([sell], candle);
  closeTo(closed.exitPrice!, 2500.26);
  assert.throws(() => processBidCandle([sell], { ...candle, spread: undefined }), /spread is unavailable/);
});
