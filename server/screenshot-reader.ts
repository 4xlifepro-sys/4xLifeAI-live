import { Type } from '@google/genai';
import type { ChartImageInput } from './chart-analysis-request.js';
import { validateChartEvidence } from './chart-evidence-validator.js';
import type { ScreenshotEvidence } from './chart-evidence-schema.js';

const EVIDENCE_PROMPT = `Inspect exactly the two attached chart screenshots together. Return STRICT JSON only and match the supplied response schema. These images are the sole source. Do not decide BUY or SELL. Do not output trade direction, entry, stop, targets, confidence, or a recommendation. Do not use news, calendars, external market data, prior knowledge, or assumptions.

For each screenshot, read only the price axis, OHLC header, actual last-price marker, candles, and date/time labels. Ignore crosshair labels, floating price tags away from the last-price marker, broker bid/ask or BUY/SELL spread boxes, broker/platform names, and toolbar text. Normalize symbols to common symbols (Gold Spot / U.S. Dollar -> XAUUSD, Bitcoin / U.S. Dollar -> BTCUSD, Nasdaq 100 -> NAS100, GBP/JPY -> GBPJPY), and strip broker names. The pair must be one 1H and one 15M screenshot of the same instrument. Do not require matching timestamps or a timezone. If the chart date is not visible, use null.

Read approximate swing highs and lows from visible candle turning points, using price-axis values and an estimated tolerance small enough to reflect the displayed axis scale. Do not require a timestamp for a swing. Return swings in chronological order as seen on the chart. Read the latest visible price and visible high/low range. Set current_price_source to the allowed source that directly marks that last price. Estimate average_candle_range from the visible closed 15M candles and return up to three recent_candle_ranges for spike checks. If candle OHLC is not individually legible, leave candles empty; never invent exact candles. Return last_candle_direction as BULLISH, BEARISH, DOJI, or null. Mark price sources only as PRICE_AXIS, OHLC_HEADER, LAST_PRICE_MARKER, or CANDLE. Never use crosshair or spread-box values. Key levels must be approximate visible swing/axis levels, not invented. Set extended_move only when visible evidence supports it, otherwise null. Return nullable values and empty arrays where evidence is unavailable.

Return exactly two screenshots, one for each image. Do not add keys.`;

const chartSchema = {
  type: Type.OBJECT,
  propertyOrdering: ['symbol', 'timeframe', 'chart_time', 'current_price', 'current_price_source', 'visible_high', 'visible_low', 'swing_points', 'key_levels', 'candles', 'broken_levels', 'extended_move', 'average_candle_range', 'recent_candle_ranges', 'last_candle_direction'],
  required: ['symbol', 'timeframe', 'chart_time', 'current_price', 'current_price_source', 'visible_high', 'visible_low', 'swing_points', 'key_levels', 'candles', 'broken_levels', 'extended_move', 'average_candle_range', 'recent_candle_ranges', 'last_candle_direction'],
  properties: {
    symbol: { type: Type.STRING, nullable: true },
    timeframe: { type: Type.STRING, nullable: true },
    chart_time: { type: Type.STRING, nullable: true },
    current_price: { type: Type.NUMBER, nullable: true },
    current_price_source: { type: Type.STRING, format: 'enum', enum: ['PRICE_AXIS', 'OHLC_HEADER', 'LAST_PRICE_MARKER', 'CANDLE'], nullable: true },
    visible_high: { type: Type.NUMBER, nullable: true },
    visible_low: { type: Type.NUMBER, nullable: true },
    swing_points: {
      type: Type.ARRAY,
      maxItems: '30',
      items: {
        type: Type.OBJECT,
        required: ['price', 'type', 'time', 'source'],
        properties: {
          price: { type: Type.NUMBER },
          type: { type: Type.STRING, format: 'enum', enum: ['HIGH', 'LOW'] },
          time: { type: Type.STRING, nullable: true },
          source: { type: Type.STRING, format: 'enum', enum: ['PRICE_AXIS', 'OHLC_HEADER', 'LAST_PRICE_MARKER', 'CANDLE'] },
        },
      },
    },
    key_levels: {
      type: Type.ARRAY,
      maxItems: '30',
      items: {
        type: Type.OBJECT,
        required: ['price', 'type', 'source'],
        properties: {
          price: { type: Type.NUMBER },
          type: { type: Type.STRING, format: 'enum', enum: ['SUPPORT', 'RESISTANCE', 'OTHER'] },
          source: { type: Type.STRING, format: 'enum', enum: ['PRICE_AXIS', 'OHLC_HEADER', 'LAST_PRICE_MARKER', 'CANDLE'] },
        },
      },
    },
    candles: {
      type: Type.ARRAY,
      maxItems: '30',
      items: {
        type: Type.OBJECT,
        required: ['time', 'open', 'high', 'low', 'close', 'closed'],
        properties: {
          time: { type: Type.STRING, nullable: true },
          open: { type: Type.NUMBER },
          high: { type: Type.NUMBER },
          low: { type: Type.NUMBER },
          close: { type: Type.NUMBER },
          closed: { type: Type.BOOLEAN },
        },
      },
    },
    broken_levels: { type: Type.ARRAY, maxItems: '30', items: { type: Type.NUMBER } },
    extended_move: { type: Type.BOOLEAN, nullable: true },
    average_candle_range: { type: Type.NUMBER, nullable: true },
    recent_candle_ranges: { type: Type.ARRAY, maxItems: '3', items: { type: Type.NUMBER } },
    last_candle_direction: { type: Type.STRING, format: 'enum', enum: ['BULLISH', 'BEARISH', 'DOJI'], nullable: true },
  },
};

const responseSchema = {
  type: Type.OBJECT,
  required: ['screenshots'],
  properties: {
    screenshots: { type: Type.ARRAY, minItems: '2', maxItems: '2', items: chartSchema },
  },
};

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

function isIncompleteEvidence(evidence: ScreenshotEvidence): boolean {
  const charts = evidence.charts;
  if (charts.length !== 2 || charts.some(chart => !chart.instrument || !chart.timeframe || chart.currentPrice === null || chart.visibleHigh === null || chart.visibleLow === null)) return true;
  return charts[0].instrument !== charts[1].instrument || !charts.some(chart => chart.timeframe === '1H') || !charts.some(chart => chart.timeframe === '15M');
}

export class GeminiInvalidJsonError extends Error {
  constructor() {
    super('Gemini returned invalid JSON after one retry.');
    this.name = 'GeminiInvalidJsonError';
  }
}

function parseEvidence(text: string | null | undefined): ScreenshotEvidence | null {
  if (typeof text !== 'string' || !text.trim()) return null;
  try {
    return validateChartEvidence(JSON.parse(text));
  } catch {
    return null;
  }
}

export async function readScreenshotEvidence(
  ai: GeminiChartReader,
  images: [ChartImageInput, ChartImageInput],
  timeoutMs = 45_000,
): Promise<ScreenshotEvidence> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const analyze = async (): Promise<ScreenshotEvidence> => {
    const requestBase = {
      model: 'gemini-2.5-flash',
      contents: [{
        role: 'user',
        parts: [
          { text: EVIDENCE_PROMPT },
          { inlineData: { mimeType: images[0].mimeType, data: images[0].data } },
          { inlineData: { mimeType: images[1].mimeType, data: images[1].data } },
        ],
      }],
      config: { temperature: 0, responseMimeType: 'application/json', responseSchema },
    };

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const request = attempt === 0 ? requestBase : {
        ...requestBase,
        contents: [{
          ...requestBase.contents[0],
          parts: [
            requestBase.contents[0].parts[0],
            { text: 'Your previous response was incomplete or invalid JSON. Retry once with the complete strict JSON object matching the schema; do not omit required keys.' },
            requestBase.contents[0].parts[1],
            requestBase.contents[0].parts[2],
          ],
        }],
      };
      const response = await ai.models.generateContent(request);
      const evidence = parseEvidence(response.text);
      if (!evidence) {
        if (attempt === 1) throw new GeminiInvalidJsonError();
        continue;
      }
      if (!isIncompleteEvidence(evidence)) return evidence;
      if (attempt === 1) return evidence;
    }
    return emptyEvidence();
  };

  try {
    return await Promise.race([
      analyze(),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => {
          const error = new Error('Gemini chart analysis timed out.');
          error.name = 'GeminiTimeoutError';
          reject(error);
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}
