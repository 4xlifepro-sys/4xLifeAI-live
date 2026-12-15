import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

process.env.GEMINI_API_KEY = 'screenshot-test-key';

const { validateChartAnalysisRequest } = await import('./server/chart-analysis-request.ts');
const { validateChartEvidence } = await import('./server/chart-evidence-validator.ts');
const { registerChartAnalysisRoute } = await import('./server/chart-analysis-route.ts');
const { readScreenshotEvidence } = await import('./server/screenshot-reader.ts');
const { decideScreenshotTrade } = await import('./server/screenshot-strategy.ts');
const { formatChartAnalysisResponse } = await import('./server/chart-analysis-response.ts');

const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+nm9sAAAAASUVORK5CYII=';
const validRequest = { imageBase64: png, imageBase64_2: png };
const validEvidence = {
  charts: [
    { instrument: 'EURUSD', timeframe: '1H', visiblePrices: [{ value: 1.0825, source: 'CANDLE_CLOSE', visibleLabel: 'C 1.0825' }], structure: 'Visible higher swing high', visibleLevels: [], closedCandleEvidence: 'Candle is closed', uncertainties: [], conflicts: [] },
    { instrument: 'EURUSD', timeframe: '15M', visiblePrices: [{ value: 1.0822, source: 'PRICE_MARKER', visibleLabel: '1.0822' }], structure: 'Price is near a visible prior low', visibleLevels: [], closedCandleEvidence: null, uncertainties: [], conflicts: [] },
  ],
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
  next();
}

test('request validation requires exactly two real image data URIs', () => {
  assert.equal(validateChartAnalysisRequest(validRequest).ok, true);
  assert.equal(validateChartAnalysisRequest({ imageBase64: png }).ok, false);
  assert.equal(validateChartAnalysisRequest({ ...validRequest, extra: png }).ok, false);
  assert.equal(validateChartAnalysisRequest({ imageBase64: 'data:image/png;base64,abcd', imageBase64_2: png }).ok, false);
});

test('evidence validation flags missing, conflicting, or mismatched screenshot evidence', () => {
  assert.deepEqual(validateChartEvidence(validEvidence).validationIssues, []);
  const mismatched = validateChartEvidence({ charts: [validEvidence.charts[0], { ...validEvidence.charts[1], instrument: 'GBPUSD' }] });
  assert.ok(mismatched.validationIssues.some(issue => issue.includes('different instruments')));
  const unclear = validateChartEvidence({ charts: [{}, {}] });
  assert.ok(unclear.validationIssues.length > 0);
  const conflicting = validateChartEvidence({ charts: [{ ...validEvidence.charts[0], conflicts: ['Structure conflicts with visible levels'] }, validEvidence.charts[1]] });
  assert.ok(conflicting.validationIssues.some(issue => issue.includes('Structure conflicts')));
});

test('one Gemini request receives both screenshots and returns NO TRADE without side effects', async () => {
  let calls = 0;
  let sentRequest;
  const ai = { models: { generateContent: async request => { calls++; sentRequest = request; return { text: JSON.stringify(validEvidence) }; } } };
  await withServer(app => registerChartAnalysisRoute(app, testAuth, ai), async base => {
    const response = await fetch(`${base}/api/chart-analyzer`, {
      method: 'POST',
      headers: { authorization: 'Bearer screenshot-test', 'content-type': 'application/json' },
      body: JSON.stringify(validRequest),
    });
    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.equal(payload.success, true);
    assert.deepEqual(Object.keys(payload.analysis).sort(), ['decision', 'reason', 'screenshots']);
    assert.equal(payload.analysis.decision, 'NO TRADE');
    assert.match(payload.analysis.reason, /BUY and SELL are disabled/);
    assert.deepEqual(payload.analysis.screenshots.map(chart => chart.timeframe), ['1H', '15M']);
    assert.deepEqual(payload.analysis.screenshots.map(chart => chart.instrument), ['EURUSD', 'EURUSD']);
    assert.equal(payload.analysis.screenshots[0].visiblePrices[0].value, 1.0825);
    assert.equal(payload.analysis.screenshots[0].visiblePrices[0].source, 'CANDLE_CLOSE');
    assert.equal('marketStructure' in payload.analysis, false);
    assert.equal('support' in payload.analysis, false);
    assert.equal('calendar' in payload.analysis, false);
  });
  assert.equal(calls, 1);
  const parts = sentRequest.contents[0].parts;
  assert.equal(parts.length, 3);
  assert.equal(parts[1].inlineData.data, png.split(',')[1]);
  assert.equal(parts[2].inlineData.data, png.split(',')[1]);
});

test('missing Gemini fields yield NO TRADE with explicit warnings', () => {
  const evidence = validateChartEvidence({ charts: [{}, {}] });
  const decision = decideScreenshotTrade(evidence);
  assert.equal(decision.decision, 'NO TRADE');
  assert.equal(decision.entry, null);
  assert.equal(decision.stopLoss, null);
  assert.ok(decision.warnings.length > 0);
});

test('malformed Gemini JSON is fail-closed and Gemini failures do not use fallback analysis', async () => {
  const reader = { models: { generateContent: async () => ({ text: 'not-json' }) } };
  const checked = validateChartAnalysisRequest(validRequest);
  const malformed = await readScreenshotEvidence(reader, checked.images);
  assert.ok(malformed.validationIssues.length > 0);
  let fallbackCalls = 0;
  await withServer(app => registerChartAnalysisRoute(app, testAuth, { models: { generateContent: async () => { fallbackCalls++; throw Object.assign(new Error('provider unavailable'), { status: 503 }); } } }), async base => {
    const response = await fetch(`${base}/api/chart-analyzer`, {
      method: 'POST',
      headers: { authorization: 'Bearer screenshot-test', 'content-type': 'application/json' },
      body: JSON.stringify(validRequest),
    });
    assert.equal(response.status, 503);
    const payload = await response.json();
    assert.equal(payload.success, false);
    assert.equal(payload.code, 'ANALYSIS_UNAVAILABLE');
  });
  assert.equal(fallbackCalls, 1);
});

test('timed out Gemini request is surfaced as unavailable', async () => {
  const pending = new Promise(() => {});
  const checked = validateChartAnalysisRequest(validRequest);
  await assert.rejects(() => readScreenshotEvidence({ models: { generateContent: async () => pending } }, checked.images, 5), error => error.name === 'GeminiTimeoutError');
});

test('chart analyzer only renders the validated no-trade screenshot contract', () => {
  const source = readFileSync(new URL('./src/pages/ChartAnalyzer.tsx', import.meta.url), 'utf8');
  assert.match(source, /isAnalysisResult\(data\.analysis\)/);
  assert.match(source, /result\.screenshots\.map/);
  assert.doesNotMatch(source, /Timeframes aligned|No high-impact news|\bWAIT\b|\btrend\b|\bmomentum\b|\bbreakout\b|\bpullback\b|marketStructure|support:|resistance:|result\.reasoning|result\.warnings|result\.evidence|calendar|result\.screenshots\.map\([^)]*\.structure/);
  assert.match(source, /Screenshot details/);
  assert.match(source, /!screenshot\.instrument &&/);
  assert.match(source, /!screenshot\.timeframe &&/);
  assert.match(source, /\{result\.reason\}/);
});

test('server runtime no longer contains the legacy chart or calendar decision path', () => {
  const source = readFileSync(new URL('./server.ts', import.meta.url), 'utf8');
  assert.match(source, /registerChartAnalysisRoute\(app, requireAuth, ai\)/);
  assert.doesNotMatch(source, /chartAnalyzerPrompt|readVisibleChartHeaderData|ff_calendar_thisweek\.json|publishManualSignal|publishBuiltSignal|extractCopilotSignal/);
});
