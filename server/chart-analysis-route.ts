import type { Express, RequestHandler, Response } from 'express';
import type { GeminiChartReader } from './screenshot-reader.js';
import { validateChartAnalysisRequest } from './chart-analysis-request.js';
import { formatChartAnalysisResponse } from './chart-analysis-response.js';
import { readScreenshotEvidence } from './screenshot-reader.js';
import { decideScreenshotTrade } from './screenshot-strategy.js';

export function registerChartAnalysisRoute(app: Pick<Express, 'post'>, requireAuth: RequestHandler, ai: GeminiChartReader | null) {
  app.post('/api/chart-analyzer', requireAuth, async (req, res: Response) => {
    const checked = validateChartAnalysisRequest(req.body);
    if ('error' in checked) return res.status(400).json({ success: false, code: 'INVALID_SCREENSHOTS', error: checked.error });
    if (!process.env.GEMINI_API_KEY || !ai) {
      return res.status(503).json({ success: false, code: 'ANALYSIS_UNAVAILABLE', error: 'Chart analysis is temporarily unavailable. No analysis was saved or charged.' });
    }

    try {
      const evidence = await readScreenshotEvidence(ai, checked.images);
      const decision = decideScreenshotTrade(evidence);
      return res.json(formatChartAnalysisResponse(decision));
    } catch (error: any) {
      const status = error?.name === 'GeminiTimeoutError' ? 504 : error?.status === 429 || error?.status === 503 ? 503 : 502;
      return res.status(status).json({
        success: false,
        code: 'ANALYSIS_UNAVAILABLE',
        error: 'Chart analysis is temporarily unavailable. No analysis was saved or charged. Please try again later.',
      });
    }
  });
}
