import assert from 'node:assert/strict';
import test from 'node:test';
import { registerLegacyChartAnalyzerRoute, generateLegacyChartAnalysis, classifyLegacyGeminiFailure } from './server/legacy-chart-analyzer-route.ts';

function createRoute(ai = null) {
  const auth = () => {};
  const routes = [];
  const app = { post: (path, ...handlers) => routes.push({ path, handlers }) };
  registerLegacyChartAnalyzerRoute(app, auth, ai);
  return { auth, route: routes[0] };
}

test('legacy analyzer route stays on its path and requires authentication', () => {
  const { auth, route } = createRoute();
  assert.equal(route.path, '/api/chart-analyzer');
  assert.equal(route.handlers[0], auth);
  assert.equal(typeof route.handlers[1], 'function');
});

test('legacy analyzer reports a friendly unavailable response when Gemini is not configured', async () => {
  const { route } = createRoute();
  let statusCode = 200;
  let payload;
  const response = {
    status(code) {
      statusCode = code;
      return this;
    },
    json(value) {
      payload = value;
      return this;
    },
  };
  await route.handlers[1]({}, response);
  assert.equal(statusCode, 503);
  assert.equal(payload.success, false);
  assert.equal(payload.code, 'GEMINI_KEY_MISSING');
  assert.equal(payload.error, 'Chart analysis is temporarily unavailable.');
});

test('legacy Gemini analysis retries incomplete JSON once with a larger output budget', async () => {
  const fields = {
    instrument: 'EURUSD', timeframe: '1H/15M', trend: 'Bearish', marketStructure: 'Lower highs',
    support: '1.0700', resistance: '1.0750', trade: 'WAIT', entryType: 'WAITING', triggerPrice: '',
    screenshotMarketPrice: '1.0713', entry: '1.0713', stopLoss: 'N/A', tp1: 'N/A', tp2: 'N/A', tp3: 'N/A',
    riskReward: 'N/A', confidence: 40, reasoning: 'Wait for confirmation', warnings: '', newsHasEvent: false,
    newsEvent: '', newsTime: '', newsPrediction: 'NEUTRAL', newsProbability: 0, newsReason: '', newsBigMove: false,
    tfStatus: 'CONFLICT', tfNote: 'Timeframes disagree',
  };
  const sent = [];
  const ai = { models: { generateContent: async request => {
    sent.push(request);
    if (sent.length === 1) return { text: '{"instrument":"EURUSD",', candidates: [{ finishReason: 'MAX_TOKENS' }] };
    return { text: JSON.stringify(fields), candidates: [{ finishReason: 'STOP' }] };
  } } };
  const parts = [{ text: 'Analyze chart evidence.' }, { inlineData: { mimeType: 'image/png', data: 'image-data' } }];
  const result = await generateLegacyChartAnalysis(ai, parts);
  assert.deepEqual(result, fields);
  assert.equal(sent.length, 2);
  assert.equal(sent[0].config.maxOutputTokens, 8192);
  assert.equal(sent[1].config.maxOutputTokens, 16384);
  assert.match(sent[1].contents[0].parts[0].text, /RETRY: Return one complete compact JSON object/);
  assert.equal(sent[1].contents[0].parts[1].inlineData.data, 'image-data');
  assert.equal(sent[0].config.temperature, 0.1);
});

test('legacy Gemini retries missing schema fields and classifies terminal failures safely', async () => {
  let calls = 0;
  const ai = { models: { generateContent: async () => {
    calls += 1;
    return { text: JSON.stringify({ instrument: 'EURUSD', timeframe: '1H/15M', trade: 'WAIT' }) };
  } } };
  await assert.rejects(() => generateLegacyChartAnalysis(ai, [{ text: 'prompt' }]), { name: 'GeminiSchemaValidationError' });
  assert.equal(calls, 2);
  assert.equal(classifyLegacyGeminiFailure({ name: 'GeminiIncompleteResponseError' }).code, 'GEMINI_OUTPUT_INCOMPLETE');
  assert.equal(classifyLegacyGeminiFailure({ name: 'GeminiInvalidJsonError' }).code, 'GEMINI_INVALID_JSON');
  assert.equal(classifyLegacyGeminiFailure({ name: 'GeminiSchemaValidationError' }).code, 'GEMINI_SCHEMA_REJECTED');
  assert.equal(classifyLegacyGeminiFailure({ status: 429 }).code, 'GEMINI_QUOTA_EXCEEDED');
  assert.equal(classifyLegacyGeminiFailure({ status: 401 }).code, 'GEMINI_KEY_REJECTED');
  assert.equal(classifyLegacyGeminiFailure({ status: 404 }).code, 'GEMINI_MODEL_NOT_FOUND');
  assert.equal(classifyLegacyGeminiFailure({ message: 'request timed out' }).code, 'GEMINI_TIMEOUT');
});
