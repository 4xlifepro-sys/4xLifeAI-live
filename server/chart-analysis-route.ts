import type { Express, RequestHandler, Response } from 'express';
import type { GeminiChartReader } from './screenshot-reader.js';
import { validateChartAnalysisRequest } from './chart-analysis-request.js';
import { formatChartAnalysisResponse } from './chart-analysis-response.js';
import { readScreenshotEvidence } from './screenshot-reader.js';
import { decideScreenshotTrade } from './screenshot-strategy.js';
import { createChartAnalysisLogStore, summarizeChartAnalysisLogs, type ChartAnalysisLogStore } from './chart-analysis-store.js';
import type { LoggedOutcome } from './chart-evidence-schema.js';

const VALID_OUTCOMES = new Set<LoggedOutcome>(['TP1_HIT', 'TP2_HIT', 'SL_HIT', 'EXPIRED', 'NEVER_TRIGGERED']);
const ANALYSIS_MODEL = 'gemini-2.5-flash';

export function classifyGeminiFailure(error: unknown): { code: string; status: number; providerStatus: number | null } {
  const failure = error && typeof error === 'object' ? error as { name?: unknown; status?: unknown; message?: unknown } : {};
  const providerStatus = typeof failure.status === 'number' ? failure.status : null;
  const message = typeof failure.message === 'string' ? failure.message : '';
  if (failure.name === 'GeminiTimeoutError') return { code: 'GEMINI_TIMEOUT', status: 504, providerStatus };
  if (failure.name === 'GeminiInvalidJsonError') return { code: 'GEMINI_INVALID_JSON', status: 502, providerStatus };
  if (providerStatus === 429 || /quota|rate.?limit|resource exhausted/i.test(message)) return { code: 'GEMINI_QUOTA_EXCEEDED', status: 503, providerStatus };
  if (/api.?key.*(invalid|not valid)|invalid.*api.?key|api_key_invalid/i.test(message)) return { code: 'GEMINI_KEY_REJECTED', status: 503, providerStatus };
  if (providerStatus === 401 || providerStatus === 403) return { code: 'GEMINI_KEY_REJECTED', status: 503, providerStatus };
  if (providerStatus === 404) return { code: 'GEMINI_MODEL_NOT_FOUND', status: 502, providerStatus };
  if (providerStatus === 400 && /schema|structured output|invalid argument/i.test(message)) return { code: 'GEMINI_SCHEMA_REJECTED', status: 502, providerStatus };
  if (providerStatus === 400) return { code: 'GEMINI_REQUEST_REJECTED', status: 502, providerStatus };
  if (providerStatus === 503) return { code: 'GEMINI_PROVIDER_ERROR', status: 503, providerStatus };
  if (providerStatus !== null && providerStatus >= 500) return { code: 'GEMINI_PROVIDER_ERROR', status: 502, providerStatus };
  if (/timeout|timed out|econnreset|econnrefused|enotfound/i.test(message)) return { code: 'GEMINI_NETWORK_ERROR', status: 502, providerStatus };
  return { code: 'GEMINI_REQUEST_FAILED', status: 502, providerStatus };
}

export function safeGeminiDiagnosticMessage(error: unknown): string | null {
  if (!error || typeof error !== 'object') return null;
  const source = error as { message?: unknown };
  if (typeof source.message !== 'string' || !source.message.trim()) return null;
  return source.message
    .replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g, '[REDACTED]')
    .replace(/\b(api[_ -]?key|access[_ -]?token|authorization|secret|password)\b\s*[:=]\s*[^\s,;]+/gi, '$1=[REDACTED]')
    .replace(/\bBearer\s+[^\s]+/gi, 'Bearer [REDACTED]')
    .replace(/data:image\/[^;]+;base64,[A-Za-z0-9+/=]+/gi, '[IMAGE_DATA]')
    .slice(0, 240);
}

export function registerChartAnalysisRoute(
  app: Pick<Express, 'post' | 'get' | 'patch'>,
  requireAuth: RequestHandler,
  ai: GeminiChartReader | null,
  logStore: ChartAnalysisLogStore | null = createChartAnalysisLogStore(),
  routeBase = '/api/chart-analyzer',
) {
  app.post(`${routeBase}`, requireAuth, async (req, res: Response) => {
    const checked = validateChartAnalysisRequest(req.body);
    if ('error' in checked) return res.status(400).json({ success: false, code: 'INVALID_SCREENSHOTS', error: checked.error });
    if (!process.env.GEMINI_API_KEY || !ai) {
      console.error('[chart-analysis] provider unavailable', { code: 'GEMINI_KEY_MISSING', model: ANALYSIS_MODEL });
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
      return res.json(formatChartAnalysisResponse(decision, logId, evidence.rawGeminiJson));
    } catch (error) {
      const failure = classifyGeminiFailure(error);
      const errorName = error && typeof error === 'object' && typeof (error as { name?: unknown }).name === 'string'
        ? String((error as { name: string }).name).slice(0, 60)
        : 'UnknownError';
      console.error('[chart-analysis] provider request failed', {
        code: failure.code,
        providerStatus: failure.providerStatus,
        errorName,
        providerMessage: safeGeminiDiagnosticMessage(error),
        model: ANALYSIS_MODEL,
        imageBytes: checked.images.map(image => Buffer.byteLength(image.data, 'base64')),
      });
      return res.status(failure.status).json({
        success: false,
        code: 'ANALYSIS_UNAVAILABLE',
        error: 'Chart analysis is temporarily unavailable. No analysis was saved or charged. Please try again later.',
      });
    }
  });

  app.get(`${routeBase}/logs`, requireAuth, async (req, res: Response) => {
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

  app.patch(`${routeBase}/logs/:id/outcome`, requireAuth, async (req, res: Response) => {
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
