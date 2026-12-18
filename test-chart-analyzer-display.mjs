import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ChartAnalyzerResultCard from './src/components/ChartAnalyzerResultCard.tsx';
import { formatLegacyAnalyzerPrice, formatSignalPrice, getDecisionBadgeLabel, getExpiryLabel, getTimeframeAlignment, hasPublishableLevels } from './src/lib/chartAnalyzerDisplay.ts';

const baseResult = {
  strategy_version: 'v0.1',
  symbol: 'EURUSD',
  bias_1h: 'bearish',
  structure_15m: '15M falling: visible swing highs and lows are declining.',
  decision: 'SELL',
  order_type: 'market',
  entry: 1.0742,
  stop_loss: 1.0752,
  stop_distance: 10,
  distance_unit: 'pips',
  take_profits: [
    { label: 'TP1', price: 1.0727, risk_reward: 1.5, distance: 15, distance_unit: 'pips' },
    { label: 'TP2', price: 1.0712, risk_reward: 3, distance: 30, distance_unit: 'pips' },
    { label: 'TP3', price: 1.0692, risk_reward: 5, distance: 50, distance_unit: 'pips' },
  ],
  expiry_candles: 8,
  invalidation: 'A close above the visible swing high.',
  rationale: ['1H bias bearish.', '15M structure is falling.'],
  confidence: 'medium',
  confidence_score: 62,
  warnings: ['Screenshot evidence can be uncertain.'],
  screenshot_time: '2026-12-18T00:00:00.000Z',
  generated_at: '2026-12-18T00:00:00.000Z',
  management_style: 'A',
  current_price: 1.0742,
  support_resistance: { support: 1.0727, resistance: 1.0752, support_source: '15M swing low', resistance_source: '15M swing high' },
  what_would_make_this_a_trade: 'Wait for the entry chart to confirm the bias.',
  reason: 'The visible levels pass the checks.',
  log_id: 'test-log',
};

function renderCard(result = baseResult, overrides = {}) {
  return renderToStaticMarkup(React.createElement(ChartAnalyzerResultCard, {
    result,
    contextOnly: false,
    isAdmin: false,
    publishAvailable: false,
    copyStatus: 'idle',
    accountBalance: '',
    riskPercent: '1',
    riskBudget: Number.NaN,
    estimatedLots: null,
    positionSizeSupported: result.symbol === 'XAUUSD',
    onCopySignal: () => {},
    onAccountBalanceChange: () => {},
    onRiskPercentChange: () => {},
    ...overrides,
  }));
}

test('formats forex, JPY and gold prices at instrument precision', () => {
  assert.equal(formatSignalPrice('EURUSD', 1.1291600000000002), '1.12916');
  assert.equal(formatSignalPrice('GBPJPY', 198.123456), '198.123');
  assert.equal(formatSignalPrice('XAUUSD', 3021.2), '3021.20');
  assert.equal(formatLegacyAnalyzerPrice('1.1291600000000002', 'EUR/USD'), '1.12916');
  assert.equal(formatLegacyAnalyzerPrice('3021.2', 'Gold'), '3021.20');
  assert.equal(formatLegacyAnalyzerPrice('N/A', 'XAUUSD'), 'Price unavailable');
});

test('shows the legacy signal tiles with the real returned R:R and hides absent TP3', () => {
  const markup = renderCard({ ...baseResult, take_profits: baseResult.take_profits.slice(0, 2) });
  assert.match(markup, /Trade Levels/);
  assert.match(markup, /Use these prices to SELL/);
  assert.match(markup, /TP1 · 1\.50R/);
  assert.match(markup, /TP2 · 3\.00R/);
  assert.doesNotMatch(markup, /TP3/);
  assert.match(markup, /Expires after 2 hours/);
  assert.match(markup, /Timeframes aligned, stronger signal/);
});

test('shows limit order wording and no floating point noise', () => {
  const markup = renderCard({ ...baseResult, order_type: 'sell_limit', entry: 1.1291600000000002 });
  assert.match(markup, /SELL LIMIT/);
  assert.doesNotMatch(markup, /Sell limit/);
  assert.match(markup, /1\.12916/);
  assert.doesNotMatch(markup, /1\.1291600000000002/);
  assert.match(markup, /Educational analysis from screenshots only/);
});

test('shows NO CLEAN SETUP, watch levels, and no trade tiles for NO_TRADE', () => {
  const noTrade = {
    ...baseResult,
    decision: 'NO_TRADE',
    order_type: null,
    entry: null,
    stop_loss: null,
    stop_distance: null,
    distance_unit: null,
    take_profits: [],
  };
  const markup = renderCard(noTrade);
  assert.match(markup, /NO CLEAN SETUP/);
  assert.match(markup, /Watch plan/);
  assert.match(markup, /Ideas only/);
  assert.match(markup, /62\/80/);
  assert.doesNotMatch(markup, /STOP LOSS/);
});

test('renders BUY and Gold with a server-derived confidence bar', () => {
  const markup = renderCard({ ...baseResult, symbol: 'XAUUSD', decision: 'BUY', order_type: 'buy_limit', bias_1h: 'bullish', structure_15m: '15M bullish: visible swing highs and lows are rising.', entry: 3021.2, stop_loss: 3019.8, current_price: 3021.2 });
  assert.match(markup, /BUY LIMIT/);
  assert.match(markup, /3021\.20/);
  assert.match(markup, /62\/80/);
  assert.match(markup, /Timeframes aligned, stronger signal/);
});

test('only labels timeframe alignment when the engine fields support it', () => {
  assert.equal(getTimeframeAlignment('bearish', '15M falling'), 'ALIGNED');
  assert.equal(getTimeframeAlignment('bearish', '15M recovering'), 'DISAGREE');
  assert.equal(getTimeframeAlignment('range', '15M mixed'), 'UNKNOWN');
});

test('formats order labels and expiry from existing entry candle values', () => {
  assert.equal(getDecisionBadgeLabel('BUY', 'buy_limit'), 'BUY LIMIT');
  assert.equal(getDecisionBadgeLabel('NO_TRADE', null), 'NO CLEAN SETUP');
  assert.equal(getExpiryLabel(8), '2 hours');
});

test('requires complete BUY or SELL levels before enabling admin publication', () => {
  assert.equal(hasPublishableLevels(baseResult), true);
  assert.equal(hasPublishableLevels({ ...baseResult, take_profits: baseResult.take_profits.slice(0, 2) }), false);
  assert.equal(hasPublishableLevels({ ...baseResult, decision: 'NO_TRADE' }), false);
});

test('admin confirmation stays disabled when publishing is unavailable', () => {
  const markup = renderCard(baseResult, { isAdmin: true, publishAvailable: false });
  assert.match(markup, /Admin Confirmation/);
  assert.match(markup, /Send Confirm/);
  assert.match(markup, /disabled/);
  assert.match(markup, /Signal publishing is unavailable on this server/);
  assert.doesNotMatch(markup, /Published/);
});
