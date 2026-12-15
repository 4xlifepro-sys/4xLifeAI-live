import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

process.env.SUPABASE_URL = 'http://127.0.0.1:9';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'phase2-test-key-that-is-long-enough';
process.env.VITE_SUPABASE_URL = '';
process.env.VITE_SUPABASE_ANON_KEY = '';
process.env.DISABLE_TELEGRAM_SIGNALS = 'true';
process.env.GEMINI_API_KEY = '';

const { trackSignalAgainstCandles } = await import('./server/existing-signal-tracker.ts');
const { supabase } = await import('./server/supabase.ts');

async function captureTrackerUpdate(signal, candles) {
  assert.ok(supabase, 'test Supabase client must exist');
  const updates = [];
  const originalFrom = supabase.from;
  supabase.from = table => {
    assert.equal(table, 'signals');
    return {
      update(data) {
        updates.push(data);
        return {
          eq() {
            return {
              eq() {
                return {
                  select() {
                    return { maybeSingle: async () => ({ data: { id: signal.id }, error: null }) };
                  },
                };
              },
            };
          },
        };
      },
    };
  };
  try {
    await trackSignalAgainstCandles(signal, candles);
  } finally {
    supabase.from = originalFrom;
  }
  return updates;
}

const baseSignal = {
  id: 'test-signal',
  pair: 'EURUSD',
  direction: 'BUY',
  status: 'LIVE',
  entry_price: 1.1,
  original_sl: 1.099,
  tp1: 1.101,
  tp2: 1.102,
  tp3: 1.103,
  created_at: '2026-01-01T00:00:00.000Z',
  is_active: true,
};

test('obsolete strategy, scanner, and research sources are absent from the active project', () => {
  const removedPaths = [
    'server/scanner.ts',
    'server/engine.ts',
    'server/engine2.ts',
    'server/engine-v1-pro.ts',
    'server/engine-ema-momentum.ts',
    'server/engine-ema-trend.ts',
    'server/engine-h4-trend.ts',
    'server/engine-h4-divergence.ts',
    'server/engine-m5trend200.ts',
    'server/engine-liquidity-sweep.ts',
    'server/engine-cci.ts',
    'server/engine-amd.ts',
    'server/engine-mean-reversion.ts',
    'server/engine-trend-breakout.ts',
    'server/smc-engine.ts',
    'server/target-structure.ts',
    'server/strategy-engine.ts',
    'server/strategy-config.ts',
    'server/strategy-worker.ts',
    'server/gemini-chart-analyzer.ts',
    'server/copilot-signal-parser.ts',
    'server/news-prediction.ts',
    'server/twelvedata-scanner.ts',
    'server/legacy-signal-gates.ts',
    'server/research',
    '.cache',
  ];
  for (const path of removedPaths) assert.equal(existsSync(new URL(`./${path}`, import.meta.url)), false, path);
});

test('only the screenshot route is registered for new analysis and no legacy publisher remains', () => {
  const serverSource = readFileSync(new URL('./server.ts', import.meta.url), 'utf8');
  const trackerSource = readFileSync(new URL('./server/existing-signal-tracker.ts', import.meta.url), 'utf8');
  assert.match(serverSource, /registerChartAnalysisRoute\(app, requireAuth, ai\)/);
  assert.doesNotMatch(serverSource, /registerLegacySignalGenerationGates|startStrategyWorker|manual-signal|\/api\/admin\/strategy|copilot-signal\/analyze|signal-builder\/publish/);
  assert.doesNotMatch(serverSource, /from\(['"]signals['"]\)\.(insert|upsert)/);
  assert.match(trackerSource, /trackOpenSignals/);
  assert.doesNotMatch(trackerSource, /generateContent|detectSignalV2|detectTrendMomentumScannerV5|scanEnabledStrategy|from\(['"]signals['"]\)\.(insert|upsert)/);
  assert.match(serverSource, /\/api\/today-signals/);
  assert.match(serverSource, /\/api\/recent-closed-signals/);
  assert.match(serverSource, /\/api\/payments/);
  assert.match(serverSource, /\/api\/support/);
});

test('existing-signal tracker still records TP1 with a mocked database', async () => {
  const updates = await captureTrackerUpdate(baseSignal, [
    { timestamp: '2026-01-01T00:05:00.000Z', high: 1.1012, low: 1.1004 },
  ]);
  assert.equal(updates.length, 1);
  assert.equal(updates[0].status, 'TP1_HIT');
  assert.equal(updates[0].result, 'PARTIAL WIN');
  assert.equal(updates[0].is_active, true);
  assert.ok(Math.abs(updates[0].pips_won - 10) < 1e-8);
  assert.ok(updates[0].tp1_hit_at);
});

test('existing-signal tracker still records stop loss with a mocked database', async () => {
  const updates = await captureTrackerUpdate(baseSignal, [
    { timestamp: '2026-01-01T00:05:00.000Z', high: 1.1002, low: 1.0989 },
  ]);
  assert.equal(updates.length, 1);
  assert.equal(updates[0].status, 'STOP_LOSS_HIT');
  assert.equal(updates[0].result, 'LOSS');
  assert.equal(updates[0].is_active, false);
  assert.ok(Math.abs(updates[0].pips_lost - 10) < 1e-8);
  assert.ok(updates[0].closed_at);
});

test('existing-signal tracker preserves breakeven handling and Telegram kill switch', async () => {
  const updates = await captureTrackerUpdate({
    ...baseSignal,
    status: 'TP1_HIT',
    breakeven_at: '2026-01-01T00:03:00.000Z',
    tp1_hit_at: '2026-01-01T00:02:00.000Z',
  }, [
    { timestamp: '2026-01-01T00:05:00.000Z', high: 1.1005, low: 1.0998 },
  ]);
  assert.equal(updates.length, 1);
  assert.equal(updates[0].status, 'CLOSED');
  assert.equal(updates[0].result, 'PARTIAL WIN');
  assert.equal(updates[0].is_active, false);
  assert.ok(Math.abs(updates[0].pips_won - 10) < 1e-8);
});

test('old candles cannot change existing-signal history', async () => {
  const updates = await captureTrackerUpdate(baseSignal, [
    { timestamp: '2025-12-31T23:55:00.000Z', high: 1.104, low: 1.098 },
  ]);
  assert.equal(updates.length, 0);
});

test('admin signal-generation pages stay unavailable and dashboard hides automatic strategy controls', () => {
  const expectations = [
    ['src/pages/admin/SignalBuilder.tsx', 'NEW_SIGNAL_CREATION_TEMPORARILY_UNAVAILABLE = true'],
    ['src/pages/admin/CopilotSignal.tsx', 'COPILOT_SIGNAL_TEMPORARILY_UNAVAILABLE = true'],
    ['src/pages/admin/StrategyControl.tsx', 'STRATEGY_CONTROL_TEMPORARILY_UNAVAILABLE = true'],
  ];
  for (const [path, flag] of expectations) {
    const source = readFileSync(new URL(`./${path}`, import.meta.url), 'utf8');
    assert.match(source, new RegExp(flag));
    assert.match(source, /Temporarily Unavailable/);
  }
  assert.equal(existsSync(new URL('./src/components/StrategyMarketPanel.tsx', import.meta.url)), false);
  const analyzer = readFileSync(new URL('./src/pages/ChartAnalyzer.tsx', import.meta.url), 'utf8');
  assert.match(analyzer, /Upload exactly two chart screenshots/);
  assert.match(analyzer, /Both screenshots are checked together/);
  assert.match(analyzer, /imageBase64_2: selectedImage2/);
  assert.doesNotMatch(analyzer, /CHART_ANALYSIS_TEMPORARILY_UNAVAILABLE = true/);
  const dashboard = readFileSync(new URL('./src/components/InstitutionalDashboard.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(dashboard, /StrategyMarketPanel/);
});
