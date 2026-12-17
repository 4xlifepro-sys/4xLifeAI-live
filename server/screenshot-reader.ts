import type { ChartImageInput } from './chart-analysis-request.js';
import { validateChartEvidence } from './chart-evidence-validator.js';
import type { ScreenshotEvidence } from './chart-evidence-schema.js';

const EVIDENCE_PROMPT = `Inspect exactly the two attached chart screenshots together. Return STRICT JSON only, with the exact evidence schema below. These images are the sole source. Do not decide BUY or SELL. Do not output trade direction, entry, stop, targets, confidence, or an analysis recommendation. Do not use news, calendars, external market data, prior knowledge, or assumptions.

For each screenshot, read only information clearly visible in the price axis, OHLC header, last-price marker, candle data, and date/time labels. Ignore crosshair labels, floating price tags away from the last-price marker, broker bid/ask or BUY/SELL spread boxes, broker/platform names, and toolbar text. The current_price_source must identify the actual source and be one of PRICE_AXIS, OHLC_HEADER, LAST_PRICE_MARKER, CANDLE; if unclear use null for both source and price. Normalize symbols to common market symbols (Gold Spot / U.S. Dollar -> XAUUSD, Bitcoin / U.S. Dollar -> BTCUSD, Nasdaq 100 -> NAS100, GBP/JPY -> GBPJPY). Strip broker names. The pair must be one 1H screenshot and one 15M screenshot of the same instrument, with clearly matching chart times; chart_time must be an ISO timestamp including timezone or null.

visible_high and visible_low must be legible values from the displayed axis. swing_points may include only actual visible turning points with a legible price and time; each point source must be PRICE_AXIS, OHLC_HEADER, LAST_PRICE_MARKER, or CANDLE. key_levels must be explicitly labeled/legible values; never invent a level. For candles, include only OHLC values that are explicitly readable, fully closed, and timestamped; do not estimate values from pixels. List up to 30 candles in chronological order. If any field is not clearly legible use null or an empty list. extended_move must be true/false only when the visible swing sequence clearly supports it, otherwise null. broken_levels may list only visible key-level prices.

Exact JSON shape: {"screenshots":[{"symbol":null,"timeframe":null,"chart_time":null,"current_price":null,"current_price_source":null,"visible_high":null,"visible_low":null,"swing_points":[{"price":null,"type":"HIGH","time":null,"source":"CANDLE"}],"key_levels":[{"price":null,"type":"SUPPORT","source":"PRICE_AXIS"}],"candles":[{"time":null,"open":null,"high":null,"low":null,"close":null,"closed":true}],"broken_levels":[],"extended_move":null},{"symbol":null,"timeframe":null,"chart_time":null,"current_price":null,"current_price_source":null,"visible_high":null,"visible_low":null,"swing_points":[],"key_levels":[],"candles":[],"broken_levels":[],"extended_move":null}]}. Unknown number/time/symbol fields are null; use arrays [] if no confirmed items. Do not add any keys.`;

export interface GeminiChartReader {
  models: {
    generateContent(request: any): Promise<{ text?: string | null }>;
  };
}

function emptyEvidence(): ScreenshotEvidence {
  const evidence = validateChartEvidence({ screenshots: [{}, {}] });
  evidence.validationIssues.unshift('Gemini returned an empty or invalid response.');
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
