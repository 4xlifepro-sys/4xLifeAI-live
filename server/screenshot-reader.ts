import type { ChartImageInput } from './chart-analysis-request.js';
import { validateChartEvidence } from './chart-evidence-validator.js';
import type { ScreenshotEvidence } from './chart-evidence-schema.js';

const EVIDENCE_PROMPT = `Read both attached chart screenshots together. You are only an evidence reader. Do not make a trading decision, recommend a direction, calculate or suggest an entry, stop loss, target, risk/reward, confidence, or publication instruction. Do not use news, calendar data, external market data, prior knowledge, or assumptions.

For each image, report only what is visibly readable in that image: instrument label, chart timeframe label, visible prices with the exact source category (CANDLE_CLOSE, PRICE_MARKER, or OTHER_VISIBLE), brief visible chart structure, legible support/resistance/liquidity/FVG levels only if clearly shown, and visible evidence that a candle is closed or confirmed. Include uncertainties and contradictions; do not fill unknowns with guesses. Prices must be numeric only when all digits are clearly visible. Keep the images in attachment order.

Return JSON only with this shape:
{"charts":[{"instrument":null,"timeframe":null,"visiblePrices":[{"value":null,"source":"UNKNOWN","visibleLabel":null}],"structure":null,"visibleLevels":[{"kind":null,"value":null}],"closedCandleEvidence":null,"uncertainties":[],"conflicts":[]},{"instrument":null,"timeframe":null,"visiblePrices":[{"value":null,"source":"UNKNOWN","visibleLabel":null}],"structure":null,"visibleLevels":[{"kind":null,"value":null}],"closedCandleEvidence":null,"uncertainties":[],"conflicts":[]}]}.

Use null or empty arrays for unreadable information. The result is evidence, never a signal.`;

export interface GeminiChartReader {
  models: {
    generateContent(request: any): Promise<{ text?: string | null }>;
  };
}

function emptyEvidence(): ScreenshotEvidence {
  const evidence = validateChartEvidence({ charts: [{}, {}] });
  evidence.validationIssues.unshift('Gemini returned an empty or invalid evidence response.');
  return evidence;
}

export async function readScreenshotEvidence(
  ai: GeminiChartReader,
  images: [ChartImageInput, ChartImageInput],
  timeoutMs = 45_000,
): Promise<ScreenshotEvidence> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const response = await Promise.race([
      ai.models.generateContent({
        model: 'gemini-2.5-flash',
        contents: [{
          role: 'user',
          parts: [
            { text: EVIDENCE_PROMPT },
            { inlineData: { mimeType: images[0].mimeType, data: images[0].data } },
            { inlineData: { mimeType: images[1].mimeType, data: images[1].data } },
          ],
        }],
        config: { temperature: 0, responseMimeType: 'application/json' },
      }),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => {
          const error = new Error('Gemini chart analysis timed out.');
          error.name = 'GeminiTimeoutError';
          reject(error);
        }, timeoutMs);
      }),
    ]);

    const responseText = typeof response.text === 'string' ? response.text.trim() : '';
    if (!responseText) return emptyEvidence();
    try {
      return validateChartEvidence(JSON.parse(responseText));
    } catch {
      return emptyEvidence();
    }
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}
