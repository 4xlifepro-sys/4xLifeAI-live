import { Type } from '@google/genai';
import type { ChartImageInput } from './chart-analysis-request.js';
import { validateChartEvidence } from './chart-evidence-validator.js';
import type { ScreenshotEvidence } from './chart-evidence-schema.js';

const EVIDENCE_PROMPT = `Inspect the two attached screenshots together. Return strict JSON matching the schema. Do not decide BUY or SELL or give a recommendation. Use only visible chart evidence. Ignore crosshairs, any price tag with a plus/crosshair icon, floating labels, broker spread boxes, broker names, and toolbars. Normalize symbols (Gold Spot / U.S. Dollar -> XAUUSD, Bitcoin / U.S. Dollar -> BTCUSD, Nasdaq 100 -> NAS100, GBP/JPY -> GBPJPY). The pair must contain one 1H and one 15M chart of the same instrument. Do not require matching timestamps or a timezone; if chart date/time is unreadable, use null. Read approximate swing highs/lows chronologically and visible support/resistance/broken levels. Never invent prices. Set last_price from the colored right-axis last-price marker without a plus/crosshair icon; if unreadable, use the latest visible candle close. NEVER use the OHLC header as last_price because a crosshair can make it show a historical candle. You may separately record the OHLC header close as ohlc_header_price only to compare; it must never replace last_price. Identify last_price_source as PRICE_AXIS, LAST_PRICE_MARKER, or CANDLE. Estimate average and up to three latest 15M candle ranges from visible candles; do not invent OHLC candles. Set extended only when visible evidence supports it. Use null or empty arrays when unreadable. Return exactly two chart objects, one for each screenshot, with no extra keys.`;

const chartSchema = {
  type: Type.OBJECT,
  required: ['symbol', 'tf', 'time', 'last_price', 'price_source', 'ohlc_header_price', 'high', 'low', 'swing_highs', 'swing_lows', 'supports', 'resistances', 'broken', 'extended', 'avg_range', 'recent_ranges', 'last_dir'],
  properties: {
    symbol: { type: Type.STRING, nullable: true },
    tf: { type: Type.STRING, format: 'enum', enum: ['1H', '15M'], nullable: true },
    time: { type: Type.STRING, nullable: true },
    last_price: { type: Type.NUMBER, nullable: true },
    price_source: { type: Type.STRING, format: 'enum', enum: ['PRICE_AXIS', 'LAST_PRICE_MARKER', 'CANDLE'], nullable: true },
    ohlc_header_price: { type: Type.NUMBER, nullable: true },
    high: { type: Type.NUMBER, nullable: true },
    low: { type: Type.NUMBER, nullable: true },
    swing_highs: { type: Type.ARRAY, maxItems: '6', items: { type: Type.NUMBER } },
    swing_lows: { type: Type.ARRAY, maxItems: '6', items: { type: Type.NUMBER } },
    supports: { type: Type.ARRAY, maxItems: '4', items: { type: Type.NUMBER } },
    resistances: { type: Type.ARRAY, maxItems: '4', items: { type: Type.NUMBER } },
    broken: { type: Type.ARRAY, maxItems: '4', items: { type: Type.NUMBER } },
    extended: { type: Type.BOOLEAN, nullable: true },
    avg_range: { type: Type.NUMBER, nullable: true },
    recent_ranges: { type: Type.ARRAY, maxItems: '3', items: { type: Type.NUMBER } },
    last_dir: { type: Type.STRING, format: 'enum', enum: ['BULLISH', 'BEARISH', 'DOJI'], nullable: true },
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

function expandCompactEvidence(value: unknown): unknown {
  if (!value || typeof value !== 'object') return value;
  const response = value as { screenshots?: unknown };
  if (!Array.isArray(response.screenshots)) return value;
  return {
    ...response,
    screenshots: response.screenshots.map(chartValue => {
      if (!chartValue || typeof chartValue !== 'object') return chartValue;
      const chart = chartValue as Record<string, unknown>;
      if ('timeframe' in chart || 'swing_points' in chart || 'current_price' in chart) return chartValue;
      const highs = Array.isArray(chart.swing_highs) ? chart.swing_highs : [];
      const lows = Array.isArray(chart.swing_lows) ? chart.swing_lows : [];
      const supports = Array.isArray(chart.supports) ? chart.supports : [];
      const resistances = Array.isArray(chart.resistances) ? chart.resistances : [];
      return {
        symbol: chart.symbol,
        timeframe: chart.tf,
        chart_time: chart.time,
        current_price: chart.last_price,
        current_price_source: chart.price_source,
        ohlc_header_price: chart.ohlc_header_price,
        visible_high: chart.high,
        visible_low: chart.low,
        swing_points: [
          ...highs.map(price => ({ price, type: 'HIGH', time: null, source: 'CANDLE' })),
          ...lows.map(price => ({ price, type: 'LOW', time: null, source: 'CANDLE' })),
        ],
        key_levels: [
          ...supports.map(price => ({ price, type: 'SUPPORT', source: 'CANDLE' })),
          ...resistances.map(price => ({ price, type: 'RESISTANCE', source: 'CANDLE' })),
        ],
        candles: [],
        broken_levels: Array.isArray(chart.broken) ? chart.broken : [],
        extended_move: chart.extended,
        average_candle_range: chart.avg_range,
        recent_candle_ranges: Array.isArray(chart.recent_ranges) ? chart.recent_ranges : [],
        last_candle_direction: chart.last_dir,
      };
    }),
  };
}

function parseEvidence(text: string | null | undefined): { evidence: ScreenshotEvidence; rawJson: unknown } | null {
  if (typeof text !== 'string' || !text.trim()) return null;
  try {
    const rawJson = JSON.parse(text);
    const evidence = validateChartEvidence(expandCompactEvidence(rawJson));
    evidence.rawGeminiJson = rawJson;
    return { evidence, rawJson };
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
      const parsed = parseEvidence(response.text);
      if (!parsed) {
        if (attempt === 1) throw new GeminiInvalidJsonError();
        continue;
      }
      const evidence = parsed.evidence;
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
