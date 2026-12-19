import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CHART_ANALYZER_AUTH_MESSAGE,
  CHART_ANALYZER_DAILY_LIMIT_MESSAGE,
  SlidingWindowRateLimiter,
  createChartAnalyzerAuthMiddleware,
  dailyLimitReached,
  getDailyLimitMessage,
  parseChartImage,
  nextUtcMidnightIso,
  utcDateKey,
} from './chart-analyzer-security.js';

function responseMock() {
  const response: any = {
    statusCode: 200,
    body: undefined,
    status(code: number) { this.statusCode = code; return this; },
    json(body: unknown) { this.body = body; return this; },
  };
  return response;
}

test('missing token is rejected with 401 and the friendly sign-in message', async () => {
  const middleware = createChartAnalyzerAuthMiddleware(async () => ({ id: 'user-1' }));
  const req: any = { headers: {} };
  const res = responseMock();
  let advanced = false;
  await middleware(req, res, () => { advanced = true; });
  assert.equal(res.statusCode, 401);
  assert.equal(res.body.error, CHART_ANALYZER_AUTH_MESSAGE);
  assert.equal(advanced, false);
});

test('invalid token is rejected and a valid token attaches its user', async () => {
  const middleware = createChartAnalyzerAuthMiddleware(async (token) => token === 'valid-token' ? { id: 'user-7', email: 'user@example.com' } : null);
  const invalidResponse = responseMock();
  await middleware({ headers: { authorization: 'Bearer invalid-token' } } as any, invalidResponse, () => {});
  assert.equal(invalidResponse.statusCode, 401);
  const validResponse = responseMock();
  const validRequest: any = { headers: { authorization: 'Bearer valid-token' } };
  let advanced = false;
  await middleware(validRequest, validResponse, () => { advanced = true; });
  assert.equal(validResponse.statusCode, 200);
  assert.equal(validRequest.chartAnalyzerUser.id, 'user-7');
  assert.equal(advanced, true);
});

test('free and Pro daily limits use the configured values', () => {
  const limits = { freeDaily: 4, proDaily: 30 };
  assert.equal(dailyLimitReached(3, 'FREE', limits), false);
  assert.equal(dailyLimitReached(4, 'FREE', limits), true);
  assert.equal(getDailyLimitMessage(4, 'FREE', limits), CHART_ANALYZER_DAILY_LIMIT_MESSAGE);
  assert.equal(dailyLimitReached(29, 'PRO', limits), false);
  assert.equal(dailyLimitReached(30, 'PRO', limits), true);
  assert.equal(getDailyLimitMessage(30, 'PRO', limits), CHART_ANALYZER_DAILY_LIMIT_MESSAGE);
  assert.match(CHART_ANALYZER_DAILY_LIMIT_MESSAGE, /daily Chart Analyzer limit/i);
});

test('image validation accepts a real PNG and rejects spoofed MIME data', () => {
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a+v0AAAAASUVORK5CYII=';
  assert.equal(parseChartImage(png)?.mimeType, 'image/png');
  assert.equal(parseChartImage('data:image/png;base64,ZmFrZQ=='), null);
  assert.equal(parseChartImage('data:image/svg+xml;base64,PHN2Zy8+'), null);
});

test('rate limiter accepts five requests and rejects the sixth in one minute', () => {
  let now = 1_000;
  const limiter = new SlidingWindowRateLimiter(5, 60_000, () => now);
  for (let index = 0; index < 5; index += 1) assert.equal(limiter.allow('user:user-7'), true);
  assert.equal(limiter.allow('user:user-7'), false);
  now += 60_001;
  assert.equal(limiter.allow('user:user-7'), true);
});

test('rate limit keys isolate separate users and IP addresses', () => {
  const limiter = new SlidingWindowRateLimiter(5, 60_000, () => 1_000);
  for (let index = 0; index < 5; index += 1) assert.equal(limiter.allow('ip:192.0.2.1'), true);
  assert.equal(limiter.allow('ip:192.0.2.1'), false);
  assert.equal(limiter.allow('ip:192.0.2.2'), true);
});

test('UTC usage date resets at 00:00 UTC', () => {
  assert.equal(utcDateKey(new Date('2026-12-19T23:59:59.999Z')), '2026-12-19');
  assert.equal(utcDateKey(new Date('2026-12-20T00:00:00.000Z')), '2026-12-20');
  assert.equal(nextUtcMidnightIso(new Date('2026-12-19T18:30:00.000Z')), '2026-12-20T00:00:00.000Z');
});
