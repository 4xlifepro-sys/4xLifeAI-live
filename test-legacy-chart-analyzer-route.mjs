import assert from 'node:assert/strict';
import test from 'node:test';
import { registerLegacyChartAnalyzerRoute } from './server/legacy-chart-analyzer-route.ts';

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
  assert.equal(payload.error, 'Chart analysis is temporarily unavailable.');
});
