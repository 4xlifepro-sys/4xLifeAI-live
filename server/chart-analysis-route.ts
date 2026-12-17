import type { Express, RequestHandler, Response } from 'express';
import type { GeminiChartReader } from './screenshot-reader.js';
import { validateChartAnalysisRequest } from './chart-analysis-request.js';
import { formatChartAnalysisResponse } from './chart-analysis-response.js';
import { readScreenshotEvidence } from './screenshot-reader.js';
import { decideScreenshotTrade } from './screenshot-strategy.js';
import { createChartAnalysisLogStore, summarizeChartAnalysisLogs, type ChartAnalysisLogStore } from './chart-analysis-store.js';
import type { LoggedOutcome } from './chart-evidence-schema.js';

const VALID_OUTCOMES = new Set<LoggedOutcome>(['TP1_HIT', 'TP2_HIT', 'SL_HIT', 'EXPIRED', 'NEVER_TRIGGERED']);

export function registerChartAnalysisRoute(
  app: Pick<Express, 'post' | 'get' | 'patch'>,
  requireAuth: RequestHandler,
  ai: GeminiChartReader | null,
  logStore: ChartAnalysisLogStore | null = createChartAnalysisLogStore(),
) {
  app.post('/api/chart-analyzer', requireAuth, async (req, res: Response) => {
    const checked = validateChartAnalysisRequest(req.body);
    if ('error' in checked) return res.status(400).json({ success: false, code: 'INVALID_SCREENSHOTS', error: checked.error });
    if (!process.env.GEMINI_API_KEY || !ai) {
      return res.status(503).json({ success: false, code: 'ANALYSIS_UNAVAILABLE', error: 'Chart analysis is temporarily unavailable. No analysis was saved or charged.' });
    }
    const userId = String((req as any).user?.id || '');
    if (!userId) return res.status(401).json({ success: false, code: 'AUTH_USER_REQUIRED', error: 'Please sign in again to analyze a chart.' });

    try {
      const uploadedAt = new Date();
      const evidence = await readScreenshotEvidence(ai, checked.images);
      const decision = decideScreenshotTrade(evidence, undefined, {
        now: uploadedAt,
        uploadedAt,
        screenshotTakenJustNow: checked.screenshotTakenJustNow,
      });
      let logId: string | null = null;
      try {
        const logged = await logStore?.save(userId, decision);
        logId = logged?.id ?? null;
        if (!logId) console.error('[chart-analysis] log insert failed; returning analysis without history.');
      } catch (logError) {
        const errorName = logError instanceof Error ? logError.name : 'UnknownError';
        console.error('[chart-analysis] log insert threw; returning analysis without history.', { errorName });
      }
      return res.json(formatChartAnalysisResponse(decision, logId));
    } catch (error: any) {
      const status = error?.name === 'GeminiTimeoutError' ? 504 : error?.status === 429 || error?.status === 503 ? 503 : 502;
      return res.status(status).json({
        success: false,
        code: 'ANALYSIS_UNAVAILABLE',
        error: 'Chart analysis is temporarily unavailable. No analysis was saved or charged. Please try again later.',
      });
    }
  });

  app.get('/api/chart-analyzer/logs', requireAuth, async (req, res: Response) => {
    const userId = String((req as any).user?.id || '');
    if (!userId || !logStore) return res.status(503).json({ error: 'Analysis history is unavailable.' });
    try {
      const logs = await logStore.list(userId);
      if (logs === null) return res.status(503).json({ error: 'Analysis history is unavailable. Apply the local chart-analysis log migration first.' });
      const normalized = logs as Array<Record<string, unknown>>;
      return res.json({ logs: normalized, stats: summarizeChartAnalysisLogs(normalized) });
    } catch (error) {
      const errorName = error instanceof Error ? error.name : 'UnknownError';
      console.error('[chart-analysis] log list threw; returning a private-history error.', { errorName });
      return res.status(503).json({ error: 'Analysis history is temporarily unavailable.' });
    }
  });

  app.patch('/api/chart-analyzer/logs/:id/outcome', requireAuth, async (req, res: Response) => {
    const userId = String((req as any).user?.id || '');
    const body = req.body && typeof req.body === 'object' ? req.body as Record<string, unknown> : {};
    const outcome = body.outcome as LoggedOutcome;
    if (!userId || !logStore) return res.status(503).json({ error: 'Outcome logging is unavailable.' });
    if (!VALID_OUTCOMES.has(outcome) || typeof body.filled !== 'boolean' || typeof body.tp1_hit !== 'boolean') {
      return res.status(400).json({ error: 'Provide a valid outcome, filled flag, and TP1-hit flag.' });
    }
    try {
      const updated = await logStore.updateOutcome(userId, String(req.params.id), outcome, body.filled, body.tp1_hit);
      if (!updated) return res.status(404).json({ error: 'Analysis record was not found or could not be updated.' });
      return res.json({ success: true });
    } catch (error) {
      const errorName = error instanceof Error ? error.name : 'UnknownError';
      console.error('[chart-analysis] outcome update threw; returning an outcome error.', { errorName });
      return res.status(503).json({ error: 'Outcome logging is temporarily unavailable.' });
    }
  });
}
