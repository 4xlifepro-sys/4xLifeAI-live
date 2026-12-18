import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

process.env.GEMINI_API_KEY = 'fake-screenshot-test-key';

const { validateChartAnalysisRequest } = await import('./server/chart-analysis-request.ts');
const { validateChartEvidence } = await import('./server/chart-evidence-validator.ts');
const { classifyGeminiFailure, safeGeminiDiagnosticMessage, registerChartAnalysisRoute } = await import('./server/chart-analysis-route.ts');
const { readScreenshotEvidence } = await import('./server/screenshot-reader.ts');
const { decideScreenshotTrade, isLimitOrderExpired, isLimitOrderInvalidated, managementPlan, validateTradeLevels } = await import('./server/screenshot-strategy.ts');
const { summarizeChartAnalysisLogs } = await import('./server/chart-analysis-store.ts');
const { getMissingCTraderCredentialNames } = await import('./server/live-market-feed.ts');

const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+nm9sAAAAASUVORK5CYII=';
const validRequest = { imageBase64: png, imageBase64_2: png };
const now = new Date();
const chartTime = new Date(now.getTime() - 5 * 60_000).toISOString();
const dateAt = minutesAgo => new Date(now.getTime() - minutesAgo * 60_000).toISOString();
const candles15m = Array.from({ length: 20 }, (_, index) => ({
  time: new Date(now.getTime() - (20 - index) * 15 * 60_000).toISOString(),
  open: 100,
  high: 100.6,
  low: 99.6,
  close: index % 2 ? 100.1 : 100.2,
  closed: true,
}));
const validReading = {
  screenshots: [
    {
      symbol: 'XAUUSD', timeframe: '1H', chart_time: chartTime, current_price: 100,
      current_price_source: 'LAST_PRICE_MARKER', visible_high: 110, visible_low: 90,
      swing_points: [
        { price: 105, type: 'HIGH', time: dateAt(180), source: 'CANDLE' },
        { price: 108, type: 'HIGH', time: dateAt(60), source: 'CANDLE' },
        { price: 94, type: 'LOW', time: dateAt(120), source: 'CANDLE' },
        { price: 97, type: 'LOW', time: dateAt(30), source: 'CANDLE' },
      ],
      key_levels: [{ price: 95, type: 'SUPPORT', source: 'PRICE_AXIS' }, { price: 108, type: 'RESISTANCE', source: 'OHLC_HEADER' }],
      candles: [], broken_levels: [], extended_move: false,
    },
    {
      symbol: 'GOLD SPOT / U.S. DOLLAR PEPPERSTONE', timeframe: '15M', chart_time: chartTime, current_price: 100,
      current_price_source: 'LAST_PRICE_MARKER', visible_high: 103, visible_low: 97,
      swing_points: [
        { price: 102, type: 'HIGH', time: dateAt(45), source: 'CANDLE' },
        { price: 98, type: 'LOW', time: dateAt(30), source: 'CANDLE' },
      ],
      key_levels: [{ price: 98, type: 'SUPPORT', source: 'PRICE_AXIS' }, { price: 102, type: 'RESISTANCE', source: 'PRICE_AXIS' }],
      candles: candles15m, broken_levels: [], extended_move: false,
    },
  ],
};

const compactReading = {
  screenshots: validReading.screenshots.map(chart => ({
    symbol: chart.symbol,
    tf: chart.timeframe,
    time: chart.chart_time,
    last_price: chart.current_price,
    price_source: chart.current_price_source,
    ohlc_header_price: chart.current_price + 0.003,
    high: chart.visible_high,
    low: chart.visible_low,
    swing_highs: chart.swing_points.filter(point => point.type === 'HIGH').map(point => point.price),
    swing_lows: chart.swing_points.filter(point => point.type === 'LOW').map(point => point.price),
    supports: chart.key_levels.filter(level => level.type === 'SUPPORT').map(level => level.price),
    resistances: chart.key_levels.filter(level => level.type === 'RESISTANCE').map(level => level.price),
    broken: chart.broken_levels,
    extended: chart.extended_move,
    avg_range: chart.average_candle_range ?? null,
    recent_ranges: chart.recent_candle_ranges ?? [],
    last_dir: chart.last_candle_direction ?? null,
  })),
};

async function withServer(register, run) {
  const app = express();
  app.use(express.json({ limit: '30mb' }));
  register(app);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  try {
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

function testAuth(req, res, next) {
  if (req.headers.authorization !== 'Bearer screenshot-test') return res.status(401).json({ error: 'Test authorization required' });
  req.user = { id: 'user-1' };
  next();
}

function evidenceFrom(reading = validReading) {
  return validateChartEvidence(reading);
}

function strategyReading({ direction, orderType }) {
  const reading = structuredClone(validReading);
  const oneHour = reading.screenshots[0];
  const fifteenMinute = reading.screenshots[1];
  oneHour.symbol = 'XAUUSD';
  oneHour.visible_high = 111;
  oneHour.visible_low = 89;
  oneHour.swing_points = direction === 'BUY'
    ? [
      { price: 108, type: 'HIGH', time: dateAt(180), source: 'CANDLE' },
      { price: 92, type: 'LOW', time: dateAt(150), source: 'CANDLE' },
      { price: 110, type: 'HIGH', time: dateAt(90), source: 'CANDLE' },
      { price: 95, type: 'LOW', time: dateAt(30), source: 'CANDLE' },
    ]
    : [
      { price: 110, type: 'HIGH', time: dateAt(180), source: 'CANDLE' },
      { price: 95, type: 'LOW', time: dateAt(150), source: 'CANDLE' },
      { price: 108, type: 'HIGH', time: dateAt(90), source: 'CANDLE' },
      { price: 92, type: 'LOW', time: dateAt(30), source: 'CANDLE' },
    ];
  oneHour.key_levels = [];
  oneHour.current_price = 100;
  fifteenMinute.symbol = 'XAUUSD';
  fifteenMinute.visible_high = 103;
  fifteenMinute.visible_low = 97;
  fifteenMinute.current_price = orderType === 'buy_limit' ? 102.5 : orderType === 'sell_limit' ? 97.5 : direction === 'BUY' ? 100.05 : 99.95;
  fifteenMinute.swing_points = direction === 'BUY'
    ? [
      { price: 101, type: 'HIGH', time: dateAt(45), source: 'CANDLE' },
      { price: 99, type: 'LOW', time: dateAt(40), source: 'CANDLE' },
      { price: 102, type: 'HIGH', time: dateAt(20), source: 'CANDLE' },
      { price: 99.5, type: 'LOW', time: dateAt(10), source: 'CANDLE' },
    ]
    : [
      { price: 102, type: 'HIGH', time: dateAt(45), source: 'CANDLE' },
      { price: 100, type: 'LOW', time: dateAt(40), source: 'CANDLE' },
      { price: 101, type: 'HIGH', time: dateAt(20), source: 'CANDLE' },
      { price: 99, type: 'LOW', time: dateAt(10), source: 'CANDLE' },
    ];
  fifteenMinute.key_levels = [{
    price: 100,
    type: orderType === 'buy_limit' ? 'RESISTANCE' : orderType === 'sell_limit' ? 'SUPPORT' : direction === 'BUY' ? 'SUPPORT' : 'RESISTANCE',
    source: 'PRICE_AXIS',
  }];
  fifteenMinute.broken_levels = orderType === 'buy_limit' || orderType === 'sell_limit' ? [100] : [];
  fifteenMinute.candles = candles15m.map((candle, index) => ({
    ...candle,
    open: 100,
    high: 101.5,
    low: 98.5,
    close: index === candles15m.length - 1 ? (direction === 'BUY' ? 100.2 : 99.8) : 100.1,
  }));
  return reading;
}

function memoryStore() {
  const records = [];
  return {
    records,
    async save(userId, analysis) {
      records.push({ userId, id: `log-${records.length + 1}`, analysis });
      return { id: records[records.length - 1].id };
    },
    async list(userId) {
      return records.filter(record => record.userId === userId).map(record => ({
        id: record.id,
        strategy_version: record.analysis.strategyVersion,
        symbol: record.analysis.symbol,
        screenshot_time: record.analysis.screenshotTime,
        generated_at: record.analysis.generatedAt,
        decision: record.analysis.decision,
        order_type: record.analysis.orderType,
        entry: record.analysis.entry,
        stop_loss: record.analysis.stopLoss,
        take_profits: record.analysis.takeProfits,
        expiry_candles: record.analysis.expiryCandles,
        management_style: record.analysis.managementStyle,
        filled: null,
        result_r: null,
        outcome: null,
      }));
    },
    async updateOutcome(userId, id, outcome, filled) {
      const row = records.find(record => record.userId === userId && record.id === id);
      if (!row || row.analysis.decision === 'NO_TRADE') return false;
      row.outcome = { outcome, filled };
      return true;
    },
  };
}

test('cTrader feed reports only missing credential names and validates account ID format', () => {
  const names = ['CTRADER_CLIENT_ID', 'CTRADER_CLIENT_SECRET', 'CTRADER_ACCESS_TOKEN', 'CTRADER_ACCOUNT_ID'];
  const previous = new Map(names.map(name => [name, process.env[name]]));
  try {
    for (const name of names) delete process.env[name];
    assert.deepEqual(getMissingCTraderCredentialNames(), names);
    process.env.CTRADER_CLIENT_ID = 'configured';
    process.env.CTRADER_CLIENT_SECRET = 'configured';
    process.env.CTRADER_ACCESS_TOKEN = 'configured';
    process.env.CTRADER_ACCOUNT_ID = 'not-a-number';
    assert.deepEqual(getMissingCTraderCredentialNames(), ['CTRADER_ACCOUNT_ID']);
  } finally {
    for (const [name, value] of previous) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});


test('request validation accepts exactly two valid screenshots', () => {
  assert.equal(validateChartAnalysisRequest(validRequest).ok, true);
  assert.equal(validateChartAnalysisRequest({ ...validRequest, screenshotTakenJustNow: false }).screenshotTakenJustNow, false);
  assert.equal(validateChartAnalysisRequest({ imageBase64: png }).ok, false);
  assert.equal(validateChartAnalysisRequest({ ...validRequest, extra: png }).ok, false);
  assert.equal(validateChartAnalysisRequest({ imageBase64: 'data:image/png;base64,abcd', imageBase64_2: png }).ok, false);
});

test('symbol normalization strips broker labels and recognizes requested instruments', () => {
  const names = ['Gold Spot / U.S. Dollar Pepperstone', 'BTC/USD OANDA', 'NASDAQ 100 FXCM', 'GBP/JPY IC Markets'];
  const expected = ['XAUUSD', 'BTCUSD', 'NAS100', 'GBPJPY'];
  for (const [index, name] of names.entries()) {
    const reading = structuredClone(validReading);
    reading.screenshots[0].symbol = name;
    reading.screenshots[1].symbol = name;
    const evidence = evidenceFrom(reading);
    assert.equal(evidence.charts[0].instrument, expected[index]);
    assert.equal(evidence.charts[1].instrument, expected[index]);
  }
});

test('instrument mismatch and 1H/15M ordering are validated', () => {
  const mismatched = structuredClone(validReading);
  mismatched.screenshots[1].symbol = 'GBPUSD';
  assert.ok(evidenceFrom(mismatched).validationIssues.some(issue => issue.includes('different instruments')));
  const sameTf = structuredClone(validReading);
  sameTf.screenshots[1].timeframe = '1H';
  assert.ok(evidenceFrom(sameTf).validationIssues.some(issue => issue.includes('one 1H chart and one 15M chart')));
});

test('crosshair, OHLC-header, and spread-box prices are rejected as current-price evidence', () => {
  const reading = structuredClone(validReading);
  reading.screenshots[1].current_price_source = 'CROSSHAIR';
  reading.screenshots[1].current_price = 102;
  reading.screenshots[1].key_levels.push({ price: 101.9, type: 'RESISTANCE', source: 'SPREAD_BOX' });
  const evidence = evidenceFrom(reading);
  assert.equal(evidence.charts[1].currentPrice, null);
  assert.equal(evidence.charts[1].currentPriceSource, null);
  assert.equal(evidence.charts[1].keyLevels.some(level => level.price === 101.9), false);
  const headerReading = structuredClone(validReading);
  headerReading.screenshots[1].current_price_source = 'OHLC_HEADER';
  headerReading.screenshots[1].current_price = 102;
  const headerEvidence = evidenceFrom(headerReading);
  assert.equal(headerEvidence.charts[1].currentPrice, null);
  assert.ok(headerEvidence.validationIssues.some(issue => issue.includes('source is not allowed')));
});

test('right-axis last price wins over a crosshair OHLC header and warns on a >0.1% mismatch', () => {
  const reading = structuredClone(validReading);
  const entryChart = reading.screenshots[1];
  entryChart.current_price = 1.07137;
  entryChart.current_price_source = 'PRICE_AXIS';
  entryChart.ohlc_header_price = 1.07407;
  const evidence = evidenceFrom(reading);
  assert.equal(evidence.charts[1].currentPrice, 1.07137);
  assert.match(evidence.evidenceWarnings.join(' '), /differs from the OHLC header by more than 0.1%/);
  assert.doesNotMatch(evidence.validationIssues.join(' '), /price is unreadable/);
});

test('BUY and SELL level order passes; reversed levels and TP1 below 1.5R reject', () => {
  const buy = validateTradeLevels('BUY', 100, 98, 103, [100, 98, 103]);
  const sell = validateTradeLevels('SELL', 100, 102, 97, [100, 102, 97]);
  assert.equal(buy.valid, true);
  assert.equal(buy.riskReward, 1.5);
  assert.equal(sell.valid, true);
  assert.equal(validateTradeLevels('BUY', 100, 101, 103, [100, 101, 103]).reason, 'LEVEL_ORDER_INVALID');
  assert.equal(validateTradeLevels('BUY', 100, 98, 102, [100, 98, 102]).reason, 'TP1_RR_BELOW_1_5');
  assert.equal(validateTradeLevels('BUY', 100, 98, 103, [100, 98]).reason, 'LEVEL_NOT_VISIBLE');
});

test('only the user timing selection marks screenshots as context-only', () => {
  const reading = structuredClone(validReading);
  reading.screenshots[0].chart_time = new Date(now.getTime() - 25 * 60 * 60_000).toISOString();
  reading.screenshots[1].chart_time = reading.screenshots[0].chart_time;
  const evidence = evidenceFrom(reading);
  const current = decideScreenshotTrade(evidence, undefined, { now, uploadedAt: now, screenshotTakenJustNow: true });
  assert.doesNotMatch(current.reason, /context only/);
  assert.ok(!current.warnings.some(warning => /older than|context only/i.test(warning)));
  const markedOld = decideScreenshotTrade(evidence, undefined, { now, uploadedAt: now, screenshotTakenJustNow: false });
  assert.equal(markedOld.decision, 'NO_TRADE');
  assert.match(markedOld.reason, /context only/);
  assert.equal(markedOld.entry, null);
  assert.equal(markedOld.stopLoss, null);
});

test('screenshots with missing timezone/date and timestamp-free swings use upload time and do not trigger false evidence warnings', () => {
  const reading = structuredClone(validReading);
  for (const chart of reading.screenshots) {
    chart.chart_time = new Date(now.getTime() - 2 * 60 * 60_000).toISOString().slice(0, 16);
    chart.swing_points = chart.swing_points.map(point => ({ ...point, time: null }));
  }
  const evidence = evidenceFrom(reading);
  const result = decideScreenshotTrade(evidence, undefined, { now, uploadedAt: now, screenshotTakenJustNow: true });
  assert.equal(result.screenshotTime, now.toISOString());
  assert.equal(result.decision, 'NO_TRADE');
  assert.ok(!result.warnings.some(warning => /timestamp|timezone|swing points required|readable closed candles|older than three hours/i.test(warning)));
  const fiveHoursAgo = structuredClone(reading);
  const chartTime = new Date(now.getTime() - 5 * 24 * 60 * 60_000).toISOString();
  fiveHoursAgo.screenshots.forEach(chart => { chart.chart_time = chartTime; });
  const oldVisibleDate = decideScreenshotTrade(evidenceFrom(fiveHoursAgo), undefined, { now, uploadedAt: now, screenshotTakenJustNow: true });
  assert.doesNotMatch(oldVisibleDate.reason, /context only/);
  assert.ok(!oldVisibleDate.warnings.some(warning => /older than|context only/i.test(warning)));
  const contextOnly = decideScreenshotTrade(evidence, undefined, { now, uploadedAt: now, screenshotTakenJustNow: false });
  assert.match(contextOnly.reason, /context only/);
});

test('EURUSD live Gemini evidence yields bearish 1H, recovering 15M, and flags crosshair price mismatch', () => {
  const reading = {
    screenshots: [
      {
        symbol: 'EURUSD', timeframe: '1H', chart_time: null, current_price: 1.07139,
        current_price_source: 'LAST_PRICE_MARKER', ohlc_header_price: 1.07139, visible_high: 1.09015, visible_low: 1.06555,
        swing_points: [
          { price: 1.09015, type: 'HIGH', time: null, source: 'CANDLE' },
          { price: 1.08412, type: 'HIGH', time: null, source: 'CANDLE' },
          { price: 1.0784, type: 'HIGH', time: null, source: 'CANDLE' },
          { price: 1.0838, type: 'HIGH', time: null, source: 'CANDLE' },
          { price: 1.07635, type: 'HIGH', time: null, source: 'CANDLE' },
          { price: 1.07245, type: 'HIGH', time: null, source: 'CANDLE' },
          { price: 1.06645, type: 'LOW', time: null, source: 'CANDLE' },
          { price: 1.07355, type: 'LOW', time: null, source: 'CANDLE' },
          { price: 1.0715, type: 'LOW', time: null, source: 'CANDLE' },
          { price: 1.06555, type: 'LOW', time: null, source: 'CANDLE' },
          { price: 1.06915, type: 'LOW', time: null, source: 'CANDLE' },
        ],
        key_levels: [], candles: [], broken_levels: [], extended_move: false,
      },
      {
        symbol: 'EURUSD', timeframe: '15M', chart_time: null, current_price: 1.07137,
        current_price_source: 'LAST_PRICE_MARKER', ohlc_header_price: 1.07407, visible_high: 1.0763, visible_low: 1.06635,
        swing_points: [
          { price: 1.0763, type: 'HIGH', time: null, source: 'CANDLE' },
          { price: 1.0744, type: 'HIGH', time: null, source: 'CANDLE' },
          { price: 1.0728, type: 'HIGH', time: null, source: 'CANDLE' },
          { price: 1.0713, type: 'HIGH', time: null, source: 'CANDLE' },
          { price: 1.0721, type: 'HIGH', time: null, source: 'CANDLE' },
          { price: 1.06635, type: 'LOW', time: null, source: 'CANDLE' },
          { price: 1.0672, type: 'LOW', time: null, source: 'CANDLE' },
          { price: 1.07, type: 'LOW', time: null, source: 'CANDLE' },
          { price: 1.0682, type: 'LOW', time: null, source: 'CANDLE' },
        ],
        key_levels: [], candles: [], broken_levels: [], extended_move: false,
        average_candle_range: 0.0008, recent_candle_ranges: [0.0005, 0.0007, 0.0006], last_candle_direction: 'BULLISH',
      },
    ],
  };
  const evidence = evidenceFrom(reading);
  const result = decideScreenshotTrade(evidence, undefined, { now, uploadedAt: now, screenshotTakenJustNow: true });
  assert.equal(result.symbol, 'EURUSD');
  assert.equal(result.currentPrice, 1.07137);
  assert.equal(result.bias1h, 'bearish');
  assert.match(result.structure15m, /recovering/i);
  assert.equal(result.decision, 'NO_TRADE');
  assert.ok(!result.warnings.some(warning => /timestamp|timezone|swing points required|readable closed candles|does not provide 20 readable candles|older than three hours|directional bias/i.test(warning)));
  assert.ok(result.warnings.some(warning => warning.includes('right-axis last price differs from the OHLC header')));
  assert.equal(result.supportResistance.support, 1.07);
  assert.equal(result.supportResistance.supportSource, '15M swing low');
  assert.equal(result.supportResistance.resistance, 1.0721);
  assert.equal(result.supportResistance.resistanceSource, '15M swing high');
  assert.ok(result.supportResistance.resistance > result.currentPrice);
  assert.match(result.whatWouldMakeThisATrade, /readable 15M setup must confirm the 1H direction/);
  assert.ok(result.rationale.length <= 3);
  assert.match(result.reason, /15M structure does not confirm/);
});

test('Gold golden screenshot evidence needs no timezone, swing timestamp, or exact candle list', () => {
  const reading = structuredClone(validReading);
  for (const chart of reading.screenshots) {
    chart.symbol = 'GOLD SPOT / U.S. DOLLAR PEPPERSTONE';
    chart.chart_time = null;
    chart.current_price = 3300;
    chart.visible_high = 3400;
    chart.visible_low = 3200;
    chart.swing_points = chart.swing_points.map(point => ({ ...point, time: null }));
  }
  reading.screenshots[1].average_candle_range = 8;
  reading.screenshots[1].recent_candle_ranges = [4, 5, 4];
  const evidence = evidenceFrom(reading);
  const result = decideScreenshotTrade(evidence, undefined, { now, uploadedAt: now, screenshotTakenJustNow: true });
  assert.equal(result.symbol, 'XAUUSD');
  assert.equal(result.screenshotTime, now.toISOString());
  assert.ok(!result.warnings.some(warning => /timestamp|timezone|swing points required|readable closed candles/i.test(warning)));
});

test('spike candle rule identifies a recent range above three times baseline', () => {
  const normal = evidenceFrom();
  assert.equal(decideScreenshotTrade(normal).warnings.some(warning => warning.includes('three times')), false);
  const reading = structuredClone(validReading);
  reading.screenshots[1].candles[19].high = 105;
  const result = decideScreenshotTrade(evidenceFrom(reading));
  assert.equal(result.decision, 'NO_TRADE');
  assert.ok(result.warnings.some(warning => warning.includes('three times')));
  assert.match(result.reason, /High volatility/);
});

test('limit ideas expire after eight 15M candles and invalidate on broken level', () => {
  assert.equal(isLimitOrderExpired(7), false);
  assert.equal(isLimitOrderExpired(8), true);
  assert.equal(isLimitOrderInvalidated('BUY', 96, 97), true);
  assert.equal(isLimitOrderInvalidated('SELL', 104, 103), true);
});

test('sample evidence produces validated market and limit BUY/SELL ideas plus fail-closed NO_TRADE', () => {
  const cases = [
    { direction: 'BUY', orderType: 'market', decision: 'BUY' },
    { direction: 'SELL', orderType: 'market', decision: 'SELL' },
    { direction: 'BUY', orderType: 'buy_limit', decision: 'BUY' },
    { direction: 'SELL', orderType: 'sell_limit', decision: 'SELL' },
  ];
  for (const scenario of cases) {
    const evidence = evidenceFrom(strategyReading(scenario));
    const result = decideScreenshotTrade(evidence, undefined, { now, managementStyle: 'A' });
    assert.equal(result.decision, scenario.decision, `${scenario.direction} ${scenario.orderType}: ${result.reason}`);
    assert.equal(result.orderType, scenario.orderType);
    assert.equal(result.confidence === 'low' || result.confidence === 'medium', true);
    assert.ok(result.entry && result.stopLoss);
    assert.ok(result.takeProfits[0].riskReward >= 1.5);
    assert.equal(result.strategyVersion, 'v0.1');
  }
  const noTrade = decideScreenshotTrade(evidenceFrom(), undefined, { now });
  assert.equal(noTrade.decision, 'NO_TRADE');
  assert.equal(noTrade.entry, null);
  assert.equal(noTrade.stopLoss, null);
  assert.deepEqual(noTrade.takeProfits, []);
  assert.match(managementPlan('A'), /50% at TP1/);
  assert.match(managementPlan('B'), /no breakeven/);
  assert.match(managementPlan('C'), /TP1, TP2, and TP3/);
  assert.match(managementPlan('D'), /single target/);
});


test('Gemini retries once when JSON is incomplete and keeps original image data', async () => {
  let calls = 0;
  const ai = { models: { generateContent: async request => {
    calls += 1;
    if (calls === 1) return { text: '{"screenshots":[' };
    assert.equal(request.contents[0].parts[2].inlineData.data, png.split(',')[1]);
    assert.equal(request.contents[0].parts[3].inlineData.data, png.split(',')[1]);
    return { text: JSON.stringify(compactReading) };
  } } };
  const checked = validateChartAnalysisRequest(validRequest);
  const evidence = await readScreenshotEvidence(ai, checked.images);
  assert.equal(calls, 2);
  assert.equal(evidence.charts[0].instrument, 'XAUUSD');
});

test('Gemini receives both screenshots once and is asked for evidence only', async () => {
  let calls = 0;
  let sentRequest;
  const ai = { models: { generateContent: async request => { calls++; sentRequest = request; return { text: JSON.stringify(compactReading) }; } } };
  const checked = validateChartAnalysisRequest(validRequest);
  const evidence = await readScreenshotEvidence(ai, checked.images);
  assert.equal(calls, 1);
  assert.equal(evidence.charts[0].instrument, 'XAUUSD');
  assert.equal(evidence.charts[0].swingPoints.length, 4);
  assert.deepEqual(evidence.rawGeminiJson, compactReading);
  assert.equal(evidence.charts[0].swingPoints[0].time, null);
  const parts = sentRequest.contents[0].parts;
  assert.equal(parts.length, 3);
  assert.match(parts[0].text, /Do not decide BUY or SELL/);
  assert.match(parts[0].text, /NEVER use the OHLC header as last_price/);
  assert.match(parts[0].text, /price_source/);
  assert.match(parts[0].text, /exactly two chart objects/);
  assert.match(parts[0].text, /timezone/);
  assert.equal(parts[1].inlineData.data, png.split(',')[1]);
  assert.equal(parts[2].inlineData.data, png.split(',')[1]);
  assert.equal(sentRequest.config.temperature, 0);
  assert.equal(sentRequest.config.responseMimeType, 'application/json');
  const compactSchema = sentRequest.config.responseSchema.properties.screenshots.items.properties;
  assert.equal(compactSchema.candles, undefined);
  assert.equal(compactSchema.swing_points, undefined);
  assert.equal(compactSchema.swing_highs.maxItems, '6');
  assert.equal(compactSchema.last_price.type, 'NUMBER');
  assert.equal(compactSchema.price_source.enum.includes('OHLC_HEADER'), false);
});

test('analysis route saves every successful NO_TRADE result and exposes private stats/outcome APIs', async () => {
  const store = memoryStore();
  let calls = 0;
  const ai = { models: { generateContent: async () => { calls++; return { text: JSON.stringify(validReading) }; } } };
  await withServer(app => registerChartAnalysisRoute(app, testAuth, ai, store), async base => {
    const response = await fetch(`${base}/api/chart-analyzer`, {
      method: 'POST', headers: { authorization: 'Bearer screenshot-test', 'content-type': 'application/json' }, body: JSON.stringify(validRequest),
    });
    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.equal(payload.analysis.decision, 'NO_TRADE');
    assert.equal(payload.analysis.strategy_version, 'v0.1');
    assert.deepEqual(payload.raw_gemini_json, validReading);
    assert.equal(payload.analysis.entry, null);
    assert.equal(typeof payload.log_id, 'string');
    assert.equal(store.records.length, 1);

    const statsResponse = await fetch(`${base}/api/chart-analyzer/logs`, { headers: { authorization: 'Bearer screenshot-test' } });
    const stats = await statsResponse.json();
    assert.equal(stats.logs.length, 1);
    assert.equal(stats.stats.strategy_version, 'v0.1');
    assert.equal(stats.stats.count, 1);
    assert.equal('public_claims_allowed' in stats.stats, false);

    const outcomeResponse = await fetch(`${base}/api/chart-analyzer/logs/${payload.log_id}/outcome`, {
      method: 'PATCH', headers: { authorization: 'Bearer screenshot-test', 'content-type': 'application/json' },
      body: JSON.stringify({ outcome: 'NEVER_TRIGGERED', filled: false, tp1_hit: false }),
    });
    assert.equal(outcomeResponse.status, 404);
  });
  assert.equal(calls, 1);
});

test('log table missing, insert returns failure, or insert throws without blocking analysis', async () => {
  const ai = { models: { generateContent: async () => ({ text: JSON.stringify(validReading) }) } };
  const stores = [
    null,
    { save: async () => null, list: async () => null, updateOutcome: async () => false },
    { save: async () => { throw new Error('table not found'); }, list: async () => null, updateOutcome: async () => false },
  ];
  for (const store of stores) {
    await withServer(app => registerChartAnalysisRoute(app, testAuth, ai, store), async base => {
      const response = await fetch(`${base}/api/chart-analyzer`, {
        method: 'POST', headers: { authorization: 'Bearer screenshot-test', 'content-type': 'application/json' }, body: JSON.stringify(validRequest),
      });
      assert.equal(response.status, 200);
      const payload = await response.json();
      assert.equal(payload.success, true);
      assert.equal(payload.analysis.decision, 'NO_TRADE');
      assert.equal(payload.analysis.strategy_version, 'v0.1');
      assert.equal(payload.log_id, null);
    });
  }
  const throwingLogStore = {
    save: async () => null,
    list: async () => { throw new Error('private database failure'); },
    updateOutcome: async () => { throw new Error('private database failure'); },
  };
  await withServer(app => registerChartAnalysisRoute(app, testAuth, ai, throwingLogStore), async base => {
    const statsResponse = await fetch(`${base}/api/chart-analyzer/logs`, { headers: { authorization: 'Bearer screenshot-test' } });
    assert.equal(statsResponse.status, 503);
    assert.equal((await statsResponse.json()).error, 'Analysis history is temporarily unavailable.');
    const updateResponse = await fetch(`${base}/api/chart-analyzer/logs/log-1/outcome`, {
      method: 'PATCH', headers: { authorization: 'Bearer screenshot-test', 'content-type': 'application/json' },
      body: JSON.stringify({ outcome: 'SL_HIT', filled: true, tp1_hit: false }),
    });
    assert.equal(updateResponse.status, 503);
    assert.equal((await updateResponse.json()).error, 'Outcome logging is temporarily unavailable.');
  });
});


test('Gemini failures receive safe diagnostic categories without exposing provider messages', async () => {
  assert.equal(classifyGeminiFailure({ name: 'GeminiTimeoutError' }).code, 'GEMINI_TIMEOUT');
  assert.equal(classifyGeminiFailure({ name: 'GeminiInvalidJsonError' }).code, 'GEMINI_INVALID_JSON');
  assert.equal(classifyGeminiFailure({ status: 429 }).code, 'GEMINI_QUOTA_EXCEEDED');
  assert.equal(classifyGeminiFailure({ status: 401 }).code, 'GEMINI_KEY_REJECTED');
  assert.equal(classifyGeminiFailure({ status: 404 }).code, 'GEMINI_MODEL_NOT_FOUND');
  assert.equal(classifyGeminiFailure({ status: 400, message: 'responseSchema was rejected' }).code, 'GEMINI_SCHEMA_REJECTED');
  assert.equal(classifyGeminiFailure({ status: 400, message: 'invalid image payload' }).code, 'GEMINI_REQUEST_REJECTED');
  assert.equal(classifyGeminiFailure({ status: 503 }).code, 'GEMINI_PROVIDER_ERROR');
  assert.equal(safeGeminiDiagnosticMessage({ message: 'API key not valid: AIza123456789012345678901234567890' }), 'API key not valid: [REDACTED]');
});

test('malformed JSON, provider failure, and timeout have no alternate AI fallback', async () => {
  const checked = validateChartAnalysisRequest(validRequest);
  await assert.rejects(
    () => readScreenshotEvidence({ models: { generateContent: async () => ({ text: 'not-json' }) } }, checked.images),
    error => error.name === 'GeminiInvalidJsonError',
  );
  const pending = new Promise(() => {});
  await assert.rejects(() => readScreenshotEvidence({ models: { generateContent: async () => pending } }, checked.images, 5), error => error.name === 'GeminiTimeoutError');
  const store = memoryStore();
  await withServer(app => registerChartAnalysisRoute(app, testAuth, { models: { generateContent: async () => { throw Object.assign(new Error('provider unavailable'), { status: 503 }); } } }, store), async base => {
    const response = await fetch(`${base}/api/chart-analyzer`, {
      method: 'POST', headers: { authorization: 'Bearer screenshot-test', 'content-type': 'application/json' }, body: JSON.stringify(validRequest),
    });
    assert.equal(response.status, 503);
    assert.equal((await response.json()).code, 'ANALYSIS_UNAVAILABLE');
    assert.equal(store.records.length, 0);
  });
});

test('chart-analysis migration is additive, idempotent, and scopes authenticated reads by owner', () => {
  const migration = readFileSync(new URL('./supabase-chart-analysis-logs.sql', import.meta.url), 'utf8');
  assert.match(migration, /CREATE TABLE IF NOT EXISTS public\.chart_analysis_logs/);
  assert.match(migration, /ALTER TABLE public\.chart_analysis_logs ENABLE ROW LEVEL SECURITY/);
  assert.match(migration, /FROM pg_policies[\s\S]*policyname = 'chart_analysis_logs_select_own'/);
  assert.match(migration, /auth\.uid\(\) = user_id/);
  assert.doesNotMatch(migration, /DROP POLICY|DROP TABLE|TRUNCATE/i);
});

test('statistics stay non-promotional until 50 completed R outcomes', () => {
  const summary = summarizeChartAnalysisLogs([{ filled: true, result_r: 1 }, { filled: false, result_r: null }]);
  assert.equal(summary.count, 2);
  assert.equal(summary.completed_outcomes, 1);
  assert.equal('public_claims_allowed' in summary, false);
});

test('legacy Chart Analyzer page uses the restored route while Strategy v0.1 stays separate', () => {
  const source = readFileSync(new URL('./src/pages/ChartAnalyzer.tsx', import.meta.url), 'utf8');
  const betaSource = readFileSync(new URL('./src/pages/ChartAnalyzerBeta.tsx', import.meta.url), 'utf8');
  const resultCard = readFileSync(new URL('./src/components/ChartAnalyzerResultCard.tsx', import.meta.url), 'utf8');
  assert.match(source, /\/api\/chart-analyzer/);
  assert.match(source, /Authorization: `Bearer/);
  assert.match(source, /Chart 1 — Main screenshot \(timeframe read from chart\)/);
  assert.match(source, /Chart 2 — Additional screenshot \(timeframe read from chart\)/);
  assert.match(source, /trade: string/);
  assert.match(source, /formatLegacyAnalyzerPrice/);
  assert.match(source, /Educational analysis from screenshots only\. Not financial advice\. Trading carries risk of loss\./);
  assert.doesNotMatch(source, /Live Market: CONNECTED|institutional-grade|Real-time|live data|\/api\/prices/);
  assert.match(betaSource, /\/api\/chart-analyzer-beta/);
  assert.match(resultCard, /what_would_make_this_a_trade/);
  assert.match(resultCard, /Analysis Reasoning/);
  assert.match(resultCard, /Important Warnings/);
  assert.match(resultCard, /<details/);
  const statsSource = readFileSync(new URL('./src/pages/ChartAnalysisStats.tsx', import.meta.url), 'utf8');
  assert.match(statsSource, /\/api\/chart-analyzer-beta\/logs/);
  assert.match(statsSource, /Win rate/);
  assert.match(statsSource, /Never triggered/);
});

test('prices endpoint fails quietly and the UI has no price-feed dependency', async () => {
  await withServer(async app => {
    const { registerPriceStatusRoute } = await import('./server/price-status-route.ts');
    registerPriceStatusRoute(app);
  }, async baseUrl => {
    const response = await fetch(`${baseUrl}/api/prices`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: 'unavailable', prices: [] });
  });

  const dashboard = readFileSync(new URL('./src/pages/Dashboard.tsx', import.meta.url), 'utf8');
  const component = readFileSync(new URL('./src/components/InstitutionalDashboard.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(dashboard, /\/api\/prices|adaptCtraderData/);
  assert.doesNotMatch(component, /Market Watchlist|Prices unavailable|d\.priceStatus|d\.watchlist/);
  assert.doesNotMatch(component, /Real-time broker data/);
});

test('apex and HTTP requests redirect to canonical HTTPS www while canonical requests pass through', async () => {
  await withServer(async app => {
    app.set('trust proxy', true);
    const { registerCanonicalHostRedirect } = await import('./server/canonical-host-redirect.ts');
    registerCanonicalHostRedirect(app);
    app.get('/chart-analyzer', (_req, res) => res.send('analyzer'));
  }, async baseUrl => {
    const apex = await fetch(`${baseUrl}/chart-analyzer?from=apex`, {
      redirect: 'manual',
      headers: { 'x-forwarded-host': '4xlifeaipro.com', 'x-forwarded-proto': 'https' },
    });
    assert.equal(apex.status, 308);
    assert.equal(apex.headers.get('location'), 'https://www.4xlifeaipro.com/chart-analyzer?from=apex');

    const insecure = await fetch(`${baseUrl}/chart-analyzer`, {
      redirect: 'manual',
      headers: { 'x-forwarded-host': 'www.4xlifeaipro.com', 'x-forwarded-proto': 'http' },
    });
    assert.equal(insecure.status, 308);
    assert.equal(insecure.headers.get('location'), 'https://www.4xlifeaipro.com/chart-analyzer');

    const canonical = await fetch(`${baseUrl}/chart-analyzer`, {
      redirect: 'manual',
      headers: { 'x-forwarded-host': 'www.4xlifeaipro.com', 'x-forwarded-proto': 'https' },
    });
    assert.equal(canonical.status, 200);
    assert.equal(await canonical.text(), 'analyzer');
  });
});
test('server registers both authenticated analyzer APIs on separate routes', () => {
  const source = readFileSync(new URL('./server.ts', import.meta.url), 'utf8');
  assert.match(source, /registerLegacyChartAnalyzerRoute\(app, requireAuth, ai\)/);
  assert.match(source, /registerChartAnalysisRoute\(app, requireAdmin, ai, undefined, '\/api\/chart-analyzer-beta'\)/);
  assert.doesNotMatch(source, /chartAnalyzerPrompt|readVisibleChartHeaderData|ff_calendar_thisweek\.json|publishManualSignal|publishBuiltSignal|extractCopilotSignal/);
});
