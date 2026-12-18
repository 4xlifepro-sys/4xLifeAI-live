import type { Express, RequestHandler } from 'express';
import type { GoogleGenAI } from '@google/genai';

type FFEvent = {
  title: string;
  country: string; // currency code e.g. USD
  date: string;
  time?: string;
  impact: string;  // Low | Medium | High | Holiday
  forecast: string;
  previous: string;
  actual?: string;
};

type ChartImage = { mimeType: 'image/png' | 'image/jpeg' | 'image/webp'; data: string };

function parseChartImage(value: unknown): ChartImage | null {
  const match = String(value || '').match(/^data:(image\/(?:png|jpe?g|webp));base64,([A-Za-z0-9+/=]+)$/i);
  if (!match) return null;
  const mimeType = match[1].toLowerCase().replace('image/jpg', 'image/jpeg') as ChartImage['mimeType'];
  return { mimeType, data: match[2] };
}

function normalizeVisibleTimeframe(value: unknown): string | null {
  const label = String(value || '').toUpperCase().trim().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
  const bareMinuteMatch = label.match(/^(1|2|3|5|10|15|20|30|45|60)$/);
  if (bareMinuteMatch) return `${Number(bareMinuteMatch[1])}M`;
  const minuteMatch = label.match(/^(\d{1,2})\s*(?:M|MIN|MINS|MINUTE|MINUTES)$/) || label.match(/^M\s*(\d{1,2})$/);
  if (minuteMatch && [1, 2, 3, 4, 5, 10, 15, 20, 30, 45, 60].includes(Number(minuteMatch[1]))) return `${Number(minuteMatch[1])}M`;
  const hourMatch = label.match(/^(\d{1,2})\s*(?:H|HR|HRS|HOUR|HOURS)$/) || label.match(/^H\s*(\d{1,2})$/);
  if (hourMatch && [1, 2, 3, 4, 6, 8, 12].includes(Number(hourMatch[1]))) return `${Number(hourMatch[1])}H`;
  const dayMatch = label.match(/^(\d{1,2})\s*(?:D|DAY|DAYS)$/) || label.match(/^D\s*(\d{1,2})$/);
  if (dayMatch && [1, 2, 3].includes(Number(dayMatch[1]))) return `${Number(dayMatch[1])}D`;
  const weekMatch = label.match(/^(\d{1,2})\s*(?:W|WK|WEEK|WEEKS)$/) || label.match(/^W\s*(\d{1,2})$/);
  if (weekMatch && Number(weekMatch[1]) === 1) return '1W';
  const monthMatch = label.match(/^(\d{1,2})\s*(?:MO|MONTH|MONTHS)$/) || label.match(/^MO\s*(\d{1,2})$/);
  if (monthMatch && Number(monthMatch[1]) === 1) return '1MO';
  return null;
}

function normalizeAnalysisTimeframes(value: unknown): { image1: string | null; image2: string | null } {
  const [first = '', second = ''] = String(value || '').split(/\s*(?:\/|,|;|\band\b|&)\s*/i);
  return {
    image1: normalizeVisibleTimeframe(first),
    image2: normalizeVisibleTimeframe(second),
  };
}

function sanitizeUnverifiedTimeframes(value: unknown, verifiedTimeframes: Set<string>): string {
  const pattern = /\b(?:(\d{1,2})\s*-?\s*(?:M|MIN(?:UTE)?S?|H|HR|HRS|HOUR|HOURS|D|DAY|DAYS|W|WK|WEEK|WEEKS|MO|MONTH|MONTHS)|([MHDW])\s*(\d{1,2}))\b/gi;
  const sentences = String(value || '').split(/(?<=[.!?])\s+/);
  return sentences.filter((sentence) => {
    const mentionsRelativeTimeframe = /\b(?:higher|lower|larger|smaller)\s+time ?frames?\b|\b(?:HTF|LTF)\b/i.test(sentence);
    if (mentionsRelativeTimeframe && verifiedTimeframes.size < 2) return false;
    return Array.from(sentence.matchAll(pattern)).every((match) => {
      const timeframe = normalizeVisibleTimeframe(match[0]);
      return timeframe !== null && verifiedTimeframes.has(timeframe);
    });
  }).join(' ').replace(/\s+/g, ' ').replace(/\s+([,.!?;:])/g, '$1').trim();
}

function normalizeVisiblePrice(value: unknown): string | null {
  const raw = String(value || '').trim().replace(/\s+/g, '');
  if (!/^(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,8})?$/.test(raw)) return null;
  const normalized = raw.replace(/,/g, '');
  const price = Number(normalized);
  return Number.isFinite(price) && price > 0 ? normalized : null;
}

type GeminiAnalysis = Record<string, any>;

class GeminiInvalidJsonError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GeminiInvalidJsonError';
  }
}

class GeminiIncompleteResponseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GeminiIncompleteResponseError';
  }
}

class GeminiSchemaValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GeminiSchemaValidationError';
  }
}

function parseGeminiAnalysisResponse(response: any): GeminiAnalysis {
  const finishReason = String(response?.candidates?.[0]?.finishReason || '').toUpperCase();
  if (finishReason === 'MAX_TOKENS') throw new GeminiIncompleteResponseError('Gemini output reached its token limit');
  const text = typeof response?.text === 'string' ? response.text.trim() : '';
  if (!text) throw new GeminiIncompleteResponseError('Gemini returned an empty response');
  let analysis: unknown;
  try {
    analysis = JSON.parse(text);
  } catch {
    const match = text.match(/\{[\s\S]*\}/);
    if (!match) throw new GeminiInvalidJsonError('Gemini response did not contain a JSON object');
    try {
      analysis = JSON.parse(match[0]);
    } catch {
      throw new GeminiInvalidJsonError('Gemini response contained incomplete or invalid JSON');
    }
  }
  if (!analysis || typeof analysis !== 'object' || Array.isArray(analysis)) {
    throw new GeminiSchemaValidationError('Gemini response was not a JSON object');
  }
  const result = analysis as GeminiAnalysis;
  const requiredFields = [
    'instrument', 'timeframe', 'trend', 'marketStructure', 'support', 'resistance', 'trade', 'entryType',
    'triggerPrice', 'screenshotMarketPrice', 'entry', 'stopLoss', 'tp1', 'tp2', 'tp3', 'riskReward', 'confidence',
    'reasoning', 'warnings', 'newsHasEvent', 'newsEvent', 'newsTime', 'newsPrediction', 'newsProbability',
    'newsReason', 'newsBigMove', 'tfStatus', 'tfNote',
  ];
  if (requiredFields.some((field) => !(field in result))) {
    throw new GeminiSchemaValidationError('Gemini response omitted required analysis fields');
  }
  return result;
}

function isRetryableGeminiResponseError(error: unknown): boolean {
  return error instanceof GeminiInvalidJsonError
    || error instanceof GeminiIncompleteResponseError
    || error instanceof GeminiSchemaValidationError;
}

export async function generateLegacyChartAnalysis(ai: any, parts: any[]): Promise<GeminiAnalysis> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const requestParts = attempt === 0
      ? parts
      : parts.map((part, index) => index === 0 && typeof part?.text === 'string'
        ? { ...part, text: `${part.text}\n\nRETRY: Return one complete compact JSON object only with exactly these keys: instrument, timeframe, trend, marketStructure, support, resistance, trade, entryType, triggerPrice, screenshotMarketPrice, entry, stopLoss, tp1, tp2, tp3, riskReward, confidence, reasoning, warnings, newsHasEvent, newsEvent, newsTime, newsPrediction, newsProbability, newsReason, newsBigMove, tfStatus, tfNote. Use empty strings for unavailable optional text and null for unavailable numeric values. Do not omit keys or truncate. Preserve the same chart evidence and decision.` }
        : part);
    const response = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: [{ role: 'user', parts: requestParts }],
      config: {
        temperature: 0.1,
        responseMimeType: 'application/json',
        maxOutputTokens: attempt === 0 ? 8192 : 16384,
      },
    });
    try {
      return parseGeminiAnalysisResponse(response);
    } catch (error) {
      if (attempt === 0 && isRetryableGeminiResponseError(error)) continue;
      throw error;
    }
  }
  throw new GeminiIncompleteResponseError('Gemini did not return a complete response after retry');
}

export function classifyLegacyGeminiFailure(error: unknown): { code: string; status: number; providerStatus: number | null } {
  const failure = error && typeof error === 'object' ? error as { name?: unknown; status?: unknown; message?: unknown } : {};
  const message = typeof failure.message === 'string' ? failure.message : '';
  const providerStatus = typeof failure.status === 'number'
    ? failure.status
    : Number(message.match(/(?:HTTP|status(?: code)?)\s*[:=]?\s*(\d{3})/i)?.[1]) || null;
  if (failure.name === 'GeminiIncompleteResponseError') return { code: 'GEMINI_OUTPUT_INCOMPLETE', status: 502, providerStatus };
  if (failure.name === 'GeminiInvalidJsonError') return { code: 'GEMINI_INVALID_JSON', status: 502, providerStatus };
  if (failure.name === 'GeminiSchemaValidationError' || (providerStatus === 400 && /schema|structured output|invalid argument/i.test(message))) {
    return { code: 'GEMINI_SCHEMA_REJECTED', status: 502, providerStatus };
  }
  if (failure.name === 'GeminiTimeoutError' || /timeout|timed out|deadline exceeded/i.test(message)) return { code: 'GEMINI_TIMEOUT', status: 504, providerStatus };
  if (providerStatus === 429 || /quota|rate.?limit|resource exhausted/i.test(message)) return { code: 'GEMINI_QUOTA_EXCEEDED', status: 503, providerStatus };
  if (providerStatus === 401 || providerStatus === 403 || /api.?key.*(invalid|not valid)|invalid.*api.?key|api_key_invalid/i.test(message)) {
    return { code: 'GEMINI_KEY_REJECTED', status: 503, providerStatus };
  }
  if (providerStatus === 404) return { code: 'GEMINI_MODEL_NOT_FOUND', status: 502, providerStatus };
  if (providerStatus !== null && providerStatus >= 500) return { code: 'GEMINI_PROVIDER_ERROR', status: 502, providerStatus };
  if (/econnreset|econnrefused|enotfound|network/i.test(message)) return { code: 'GEMINI_NETWORK_ERROR', status: 502, providerStatus };
  return { code: 'GEMINI_REQUEST_FAILED', status: 502, providerStatus };
}

function safeLegacyGeminiMessage(error: unknown): string | null {
  if (!error || typeof error !== 'object') return null;
  const message = (error as { message?: unknown }).message;
  if (typeof message !== 'string' || !message.trim()) return null;
  return message
    .replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g, '[REDACTED]')
    .replace(/\b(api[_ -]?key|access[_ -]?token|authorization|secret|password)\b\s*[:=]\s*[^\s,;]+/gi, '$1=[REDACTED]')
    .replace(/\bBearer\s+[^\s]+/gi, 'Bearer [REDACTED]')
    .replace(/data:image\/[^;]+;base64,[A-Za-z0-9+/=]+/gi, '[IMAGE_DATA]')
    .slice(0, 240);
}

function timeframeMinutes(value: string | null): number | null {
  const match = String(value || '').match(/^(\d+)(MO|M|H|D|W)$/);
  if (!match) return null;
  const amount = Number(match[1]);
  const unitMinutes: Record<string, number> = { M: 1, H: 60, D: 1440, W: 10080, MO: 43200 };
  return amount > 0 ? amount * unitMinutes[match[2]] : null;
}

function chartPricePrecision(pair: unknown): number {
  const normalizedPair = String(pair || '').toUpperCase();
  if (normalizedPair.includes('JPY')) return 3;
  if (normalizedPair.includes('XAU') || normalizedPair.includes('XAG')) return 3;
  if (/BTC|ETH|SOL/.test(normalizedPair)) return 2;
  return 5;
}

function calculateRTargets(direction: string, entry: number, stopLoss: number, pair: unknown): { tp1: string; tp2: string; tp3: string } {
  const risk = Math.abs(entry - stopLoss);
  const sign = direction === 'BUY' ? 1 : -1;
  const precision = chartPricePrecision(pair);
  return {
    tp1: (entry + sign * risk).toFixed(precision),
    tp2: (entry + sign * risk * 2).toFixed(precision),
    tp3: (entry + sign * risk * 3).toFixed(precision),
  };
}

async function readVisibleChartHeaderData(ai: any, image1: ChartImage, image2: ChartImage | null): Promise<{ image1: string | null; image2: string | null; image1Close: string | null; image2Close: string | null }> {
  const parts: any[] = [
    { text: `Read the chart header in each magnified crop. Extract TWO fields per image: (1) the visible timeframe selector and (2) the active/current candle Close value explicitly labeled C in the OHLC header. In an OHLC row, the price immediately after the C label is the close. Never take a price from the right price scale, colored horizontal lines, manually drawn levels, indicator labels, bid/ask boxes, or another part of the chart. Only return a close when the number is visibly attached to the C label; otherwise return UNREADABLE. For TradingView headers, the timeframe appears between the instrument name and broker, e.g. “Euro / U.S. Dollar · 15 · Pepperstone” means 15M and “Euro / U.S. Dollar · 5 · Pepperstone” means 5M. Treat bare 1, 5, 15, or 30 as minutes. Return JSON only: {"image1":{"timeframe":"<normalized timeframe or UNREADABLE>","close":"<exact C value or UNREADABLE>"},"image2":{"timeframe":"<normalized timeframe or UNREADABLE>","close":"<exact C value or UNREADABLE>"}}. Image 1 and image 2 refer to the crops in attachment order. If image 2 is absent, set both image2 fields to UNREADABLE. Never infer or invent a value.` },
    { inlineData: { mimeType: image1.mimeType, data: image1.data } },
  ];
  if (image2) parts.push({ inlineData: { mimeType: image2.mimeType, data: image2.data } });
  try {
    const response = await ai.models.generateContent({
      model: 'gemini-2.5-pro',
      contents: [{ role: 'user', parts }],
      config: { temperature: 0, responseMimeType: 'application/json' },
    });
    const result = JSON.parse(response.text || '{}');
    return {
      image1: normalizeVisibleTimeframe(result.image1?.timeframe),
      image2: image2 ? normalizeVisibleTimeframe(result.image2?.timeframe) : null,
      image1Close: normalizeVisiblePrice(result.image1?.close),
      image2Close: image2 ? normalizeVisiblePrice(result.image2?.close) : null,
    };
  } catch (error) {
    const failure = classifyLegacyGeminiFailure(error);
    console.error('[chart-analyzer] header OCR failed', {
      code: failure.code,
      providerStatus: failure.providerStatus,
      errorName: error instanceof Error ? error.name : 'UnknownError',
      providerMessage: safeLegacyGeminiMessage(error),
    });
    return { image1: null, image2: null, image1Close: null, image2Close: null };
  }
}

function parseForexFactoryEventUtc(event: FFEvent): string | null {
  const rawTimestamp = String(event.date || '').trim();
  if (!rawTimestamp) return null;
  const timestamp = Date.parse(rawTimestamp);
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null;
}

function normalizeAnalysisNewsTime(analysis: any): string | null {
  const candidate = String(analysis?.newsTime || analysis?.news_time || '').trim();
  if (!candidate) return null;
  const parsed = new Date(candidate);
  if (!Number.isFinite(parsed.getTime())) return null;
  return parsed.toISOString();
}

function normalizeCalendarTitle(value: unknown): string {
  return String(value || '')
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function calendarDateKey(date: Date, timeZone?: string): string {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timeZone || 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);
  } catch {
    parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);
  }
  const part = (type: string) => parts.find((item) => item.type === type)?.value || '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

function pairCurrencies(pair: string): string[] {
  const normalized = String(pair || '').toUpperCase().replace(/[^A-Z]/g, '');
  if (normalized.includes('XAU') || normalized.includes('XAG') || normalized.includes('GOLD') || normalized.includes('SILVER')) return ['USD'];
  const code = normalized.slice(0, 6);
  return code.length === 6 ? [code.slice(0, 3), code.slice(3, 6)] : [];
}

function getUpcomingHighImpactEvents(events: FFEvent[], currencies: string[], timeZone?: string): Array<{ event: FFEvent; timestamp: string }> {
  const now = Date.now();
  const today = calendarDateKey(new Date(now), timeZone);
  const relevantCurrencies = new Set(currencies.map((currency) => currency.toUpperCase()));
  return events
    .map((event) => ({ event, timestamp: parseForexFactoryEventUtc(event) }))
    .filter(({ event, timestamp }) => {
      if ((event.impact || '').toLowerCase() !== 'high' || !timestamp) return false;
      const eventDate = new Date(timestamp);
      if (eventDate.getTime() <= now || calendarDateKey(eventDate, timeZone) !== today) return false;
      return relevantCurrencies.has(String(event.country || '').toUpperCase());
    })
    .sort((a, b) => new Date(a.timestamp!).getTime() - new Date(b.timestamp!).getTime())
    .map(({ event, timestamp }) => ({ event, timestamp: timestamp! }));
}

function matchCalendarEvent(events: FFEvent[], title: string, currencies: string[], timeZone?: string): string | null {
  const normalizedTitle = normalizeCalendarTitle(String(title || '').split('·')[0]);
  if (!normalizedTitle) return null;
  return getUpcomingHighImpactEvents(events, currencies, timeZone)
    .find(({ event }) => normalizeCalendarTitle(event.title) === normalizedTitle)?.timestamp || null;
}
let ffCache: { at: number; events: FFEvent[] } | null = null;
const FF_CACHE_MS = 15 * 60 * 1000; // 15 minutes

async function getEconomicCalendar(): Promise<FFEvent[]> {
  if (ffCache && Date.now() - ffCache.at < FF_CACHE_MS) {
    console.log('[calendar] cache hit', {
      ageSeconds: Math.floor((Date.now() - ffCache.at) / 1000),
      events: ffCache.events.length,
    });
    return ffCache.events;
  }
  try {
    const resp = await fetch('https://nfs.faireconomy.media/ff_calendar_thisweek.json', {
      headers: { 'User-Agent': 'Mozilla/5.0 (4xLifeAI Chart Analyzer)' },
    });
    if (!resp.ok) throw new Error(`FF feed ${resp.status}`);
    const data = (await resp.json()) as FFEvent[];
    ffCache = { at: Date.now(), events: Array.isArray(data) ? data : [] };
    console.log('[calendar] fetched live feed', {
      fetchedAtUtc: new Date(ffCache.at).toISOString(),
      events: ffCache.events.length,
    });
    return ffCache.events;
  } catch (e) {
    console.error('[calendar] fetch failed:', (e as any)?.message || e);
    return ffCache?.events || [];
  }
}

function isEconomicCalendarAvailable(): boolean {
  return Boolean(ffCache && Date.now() - ffCache.at <= FF_CACHE_MS * 2);
}

// Build a compact, high-impact-only calendar string for the analysis engine.
// We include the currency so Gemini can match it to the detected pair.
// Times are shown in the viewer's local timezone when provided (like Forex Factory).
function buildCalendarPromptBlock(events: FFEvent[], timeZone?: string): string {
  const now = Date.now();
  const today = calendarDateKey(new Date(now), timeZone);
  const highImpact = events.filter((event) => {
    if ((event.impact || '').toLowerCase() !== 'high') return false;
    const timestamp = parseForexFactoryEventUtc(event);
    if (!timestamp) return false;
    const eventDate = new Date(timestamp);
    return eventDate.getTime() > now && calendarDateKey(eventDate, timeZone) === today;
  });
  if (highImpact.length === 0) return 'NONE (no upcoming high-impact events for today).';
  return highImpact
    .sort((a, b) => Date.parse(a.date) - Date.parse(b.date))
    .slice(0, 20)
    .map((event) => {
      const timestamp = parseForexFactoryEventUtc(event);
      const date = timestamp ? new Date(timestamp) : new Date(NaN);
      let when: string;
      if (isNaN(date.getTime())) when = event.date;
      else if (timeZone) {
        try {
          when = date.toLocaleString('en-US', { timeZone, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' (user local time)';
        } catch {
          when = date.toUTCString().replace(':00 GMT', ' GMT') + ' (GMT)';
        }
      } else {
        when = date.toUTCString().replace(':00 GMT', ' GMT') + ' (GMT)';
      }
      const actual = event.actual && event.actual !== '' ? event.actual : 'PENDING';
      return `- ${when} | ${event.country} | ${event.title} | forecast: ${event.forecast || 'n/a'} | previous: ${event.previous || 'n/a'} | actual: ${actual}`;
    })
    .join('\n');
}


function normalizePair(value: unknown): string {
  const normalized = String(value || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (['GOLD', 'GOLDUSD', 'XAU', 'XAUUSDM'].includes(normalized)) return 'XAUUSD';
  if (['SILVER', 'SILVERUSD', 'XAG'].includes(normalized)) return 'XAGUSD';
  return normalized;
}

export function registerLegacyChartAnalyzerRoute(app: Express, requireAuth: RequestHandler, ai: GoogleGenAI | null): void {
  app.post("/api/chart-analyzer", requireAuth, async (req, res) => {
    if (!ai) {
      console.error('[chart-analyzer] provider unavailable', { code: 'GEMINI_KEY_MISSING', model: 'gemini-2.5-flash' });
      return res.status(503).json({ success: false, code: 'GEMINI_KEY_MISSING', error: 'Chart analysis is temporarily unavailable.' });
    }
    try {
      const { imageBase64, chartType, imageBase64_2, timezone, timeframeImageBase64, timeframeImageBase64_2 } = req.body;
      
      if (!imageBase64) {
        return res.status(400).json({ error: "No image provided" });
      }

      const image1 = parseChartImage(imageBase64);
      const image2 = imageBase64_2 ? parseChartImage(imageBase64_2) : null;
      if (!image1 || (imageBase64_2 && !image2)) {
        return res.status(400).json({ error: 'Please upload chart images in PNG, JPEG, or WebP format.' });
      }
      const base64Data = image1.data;
      const base64Data2 = image2?.data || '';
      const timeframeImage1 = (timeframeImageBase64 && parseChartImage(timeframeImageBase64)) || image1;
      const timeframeImage2 = (timeframeImageBase64_2 && parseChartImage(timeframeImageBase64_2)) || image2;
      const chartHeaderData = await readVisibleChartHeaderData(ai, timeframeImage1, timeframeImage2);
      const visibleTimeframes = chartHeaderData;

      // Fetch the free Forex Factory high-impact calendar for the news bias
      const calendarEvents = await getEconomicCalendar();
      const tz = typeof timezone === 'string' && timezone ? timezone : undefined;
      const calendarBlock = buildCalendarPromptBlock(calendarEvents, tz);
      const chartHeaderNotice = `Focused chart-header OCR: IMAGE #1 timeframe=${chartHeaderData.image1 || 'UNREADABLE'}, active candle C=${chartHeaderData.image1Close || 'UNREADABLE'}; IMAGE #2 timeframe=${chartHeaderData.image2 || 'UNREADABLE'}, active candle C=${chartHeaderData.image2Close || 'UNREADABLE'}.`;
      
      const chartAnalyzerPrompt = `You are 4xLifeAI Chart Analyzer, an expert institutional price action analyst specialized in generating actionable trading signals.

HIGH-IMPACT ECONOMIC CALENDAR (red-folder events only, ${tz ? "times in the USER'S LOCAL time" : 'times in GMT/UTC'}):
${calendarBlock}
${chartHeaderNotice}

${base64Data2 ? `TWO-CHART MODE — TWO screenshots are attached:
IMAGE #1 (first image) = the primary chart.
IMAGE #2 (second image) = a second chart for the same instrument.
Read each timeframe from the visible label in the top-left chart header. For TradingView headers, “Euro / U.S. Dollar · 15 · Pepperstone” means 15M and “Euro / U.S. Dollar · 5 · Pepperstone” means 5M. Put both detected intervals in timeframe in image order, such as "15M/5M". Do not assume IMAGE #1 or IMAGE #2 has a particular timeframe.
` : `SINGLE-CHART MODE — read the timeframe from the visible label in the top-left chart header. For example, “Euro / U.S. Dollar · 15 · Pepperstone” means 15M. Put the detected interval in timeframe. Do not infer or assume a timeframe.`}Analyze the trading chart screenshot(s) using professional price action methodology.

IMPORTANT: Analyze every attached screenshot in full for structure, trend, support/resistance, stop loss, and setup. For Entry, use the exact C value reported by the focused chart-header OCR above for the screenshot with the lowest verified timeframe. The header's active-candle Close is the screenshot market price. Ignore horizontal drawings and all price-scale labels for Entry. Never substitute a live market quote.

Determine:
1. Trend (Bullish/Bearish/Range)
2. Market Structure (HH/HL/LH/LL or Neutral)
3. Support & Resistance levels
4. Momentum (Strong/Weak/Exhausted)
5. Setup Quality (Breakout/Pullback/Rejection/Continuation)
6. Trade Decision (BUY/SELL/WAIT)
7. Entry Type (BUY STOP/SELL STOP/IMMEDIATE BUY/IMMEDIATE SELL)
8. Entry Price (use the current-price marker from the screenshot with the lowest readable timeframe)
8. Stop Loss (beyond nearest swing)
9. TP1, TP2, TP3 at exactly 1R, 2R, and 3R, calculated only from Entry and Stop Loss
10. Risk:Reward ratio
11. Confidence Score (0-80%) — never return more than 80
12. Reasoning (why this trade exists)
13. Warnings (any risks to be aware of)
14. News Bias — use only upcoming high-impact red-folder events for today in the calendar above and only currencies that belong to the detected instrument. If there are no matching events, set newsHasEvent=false; never invent a news event.
15. Timeframe Alignment (ONLY when two charts are attached; otherwise tfStatus = "SINGLE")

NEWS BIAS RULES (use ONLY the calendar events above whose currency matches the detected pair):
- First detect the instrument's currencies (e.g. EURUSD → EUR + USD; XAUUSD/Gold → USD only).
- Pick the single most important upcoming or just-released high-impact event for those currencies. If none match, set newsHasEvent=false.
- Direction logic (how the number moves the currency, then the pair):
  * Actual BEATS forecast → that currency stronger. Actual MISSES forecast → that currency weaker.
  * If not yet released (actual PENDING), lean on Forecast vs Previous (much higher forecast = market expects a strong number = currency-positive bias).
  * Convert the currency effect into a pair direction (base up or quote up), then output BUY or SELL for the pair. Use NEUTRAL only when the calendar clearly implies no directional edge.
- newsProbability: 50-75 integer. Bigger forecast-vs-previous gap or a released beat/miss = higher number. Never above 75 (news is a lean, not a certainty).
- newsReason: ONE short sentence, plain English, scenario/lean language (e.g. "NFP forecast far above previous — a strong number would lift USD and pressure Gold"). Never promise ("will rise"). Never invent numbers not in the calendar.
- newsBigMove: true if the chosen event is still PENDING (not released) and within the next ~48h; otherwise false.
- newsEvent: short label like "NFP · Fri 3:30pm" (event name + day + time EXACTLY as shown in the calendar above).
- newsTime: copy the matching event's normalized UTC timestamp from the calendar data exactly. Never calculate it from the display label, user's timezone, or current time.

MULTI-CHART RULES (apply when two screenshots are attached):
- The server first reads the timeframe labels with a focused header OCR pass. If that pass cannot read a label, use the timeframe value you returned from the full chart analysis. You MUST copy each visible chart interval into timeframe in image order; never leave it empty or write "Unclear" when the label is readable.
- Describe chart 1 and chart 2 only; never refer to an unseen or assumed timeframe.
- Read the directional bias of each chart (bullish / bearish / range).
- tfStatus = "ALIGNED" if both charts lean the same direction; "CONFLICT" if they disagree (one bullish vs the other bearish, or one strongly trending vs the other reversing).
- If tfStatus = "CONFLICT": trade MUST be "WAIT", and warnings must state that the two charts disagree.
- Do not add a timeframe-alignment confidence bonus; the server applies it only after both visible labels are verified.
- When only one chart is attached: set tfStatus = "SINGLE", tfNote = "".

CRITICAL RULES FOR SIGNAL GENERATION:
- GENERATE ACTIONABLE SIGNALS: Return BUY/SELL when there is a clear trend, visible chart structure, and confluence of price action
- Only return WAIT if: (1) setup is genuinely unclear, (2) momentum is exhausted/reversal imminent, (3) price is in a true ranging market
- For strong trends with higher highs/lows: Return BUY if trend is bullish and structure is clear (breakout or pullback both valid)
- For strong downtrends with lower lows: Return SELL if trend is bearish and structure is clear (breakout or pullback both valid)
- Stop Loss must be beyond the nearest valid swing high/low
- Never place SL inside market noise
- ENTRY PRICE RULE: the server will set Entry from the focused header OCR's active candle C value for the image with the lowest verified timeframe. Do not replace that value with a horizontal drawing, price-scale label, trigger price, support/resistance, or live quote. A pending trigger belongs only in triggerPrice.
- If the focused header OCR cannot read the active candle C value, the server sets Entry and risk targets to N/A and forces WAIT. Never infer or invent the current price.
- ENTRY TYPE RULE: use BUY STOP or SELL STOP only to describe a separate pending trigger, and put that trigger in triggerPrice. Use IMMEDIATE BUY or IMMEDIATE SELL when the screenshot shows a completed directional close and price remains near the valid setup. The Entry field still remains the screenshotMarketPrice.
- Avoid entries directly AT support/resistance; better entries are fresh breakouts or pullbacks to key levels
- Never place SL inside market noise
- Confidence is a setup-strength score, not a win-rate or profit probability. It must be an integer from 0 to 80; never return more than 80. Use: Strong clear setups = 70-80, Decent setups = 60-69, Ambiguous = 40-59, Unclear = 0-39.

Return the analysis in this exact JSON format:
{
  "instrument": "detected pair",
  "timeframe": "detected TF",
  "trend": "Bullish/Bearish/Range",
  "marketStructure": "description",
  "support": "price level",
  "resistance": "price level",
  "trade": "BUY/SELL/WAIT",
  "entryType": "BUY STOP/SELL STOP/IMMEDIATE BUY/IMMEDIATE SELL/WAITING",
  "triggerPrice": "price or empty",
  "screenshotMarketPrice": "visible screenshot price for reference or N/A",
  "entry": "same as screenshotMarketPrice",
  "stopLoss": "price",
  "tp1": "price",
  "tp2": "price",
  "tp3": "price",
  "riskReward": "ratio",
  "confidence": number,
  "reasoning": "explanation",
  "warnings": "risks",
  "newsHasEvent": true/false,
      "newsEvent": "short event label with day and time, or empty string",
  "newsTime": "ISO timestamp for the event in UTC, or empty string",
  "newsPrediction": "BUY/SELL/NEUTRAL",
  "newsProbability": number,
  "newsReason": "one short scenario sentence, or empty string",
  "newsBigMove": true/false,
  "tfStatus": "ALIGNED/CONFLICT/SINGLE",
  "tfNote": "one short sentence, or empty string"
}`;
      
      const parts: any[] = [
        { text: chartAnalyzerPrompt },
        { inlineData: { mimeType: image1.mimeType, data: base64Data } }
      ];
      if (image2) parts.push({ inlineData: { mimeType: image2.mimeType, data: base64Data2 } });

      const analysis = await generateLegacyChartAnalysis(ai, parts);
      
      if (analysis && typeof analysis === 'object') {
        const eventCurrencies = pairCurrencies(normalizePair(String(analysis.instrument || '')));
        const relevantEvents = getUpcomingHighImpactEvents(calendarEvents, eventCurrencies, tz);
        const matchedNewsTime = analysis.newsEvent
          ? matchCalendarEvent(calendarEvents, String(analysis.newsEvent), eventCurrencies, tz)
          : null;
        const selectedNewsTime = matchedNewsTime || relevantEvents[0]?.timestamp || null;
        analysis.newsTime = selectedNewsTime;
        analysis.newsHasEvent = Boolean(selectedNewsTime);
        analysis.newsStatus = !isEconomicCalendarAvailable()
          ? 'UNAVAILABLE'
          : !analysis.newsHasEvent
            ? 'NO_HIGH_IMPACT'
            : matchedNewsTime
              ? 'HIGH_IMPACT'
              : 'HIGH_IMPACT_UNASSESSED';
        if (!analysis.newsHasEvent) {
          analysis.newsEvent = '';
          analysis.newsTime = null;
          analysis.newsReason = '';
          analysis.newsProbability = undefined;
          analysis.newsBigMove = false;
        } else if (!matchedNewsTime) {
          const nextEvent = relevantEvents[0];
          analysis.newsEvent = nextEvent.event.title;
          analysis.newsPrediction = 'NEUTRAL';
          analysis.newsReason = 'A high-impact event is scheduled for this pair today, but no reliable directional news bias was available.';
          analysis.newsProbability = undefined;
          analysis.newsBigMove = new Date(nextEvent.timestamp).getTime() - Date.now() <= 48 * 60 * 60 * 1000;
        }
        const pred = String(analysis.newsPrediction || '').toUpperCase();
        analysis.newsPrediction = pred === 'BUY' || pred === 'SELL' ? pred : 'NEUTRAL';
        const prob = Number(analysis.newsProbability);
        analysis.newsProbability = analysis.newsHasEvent && isFinite(prob)
          ? Math.max(50, Math.min(75, Math.round(prob)))
          : undefined;
        analysis.newsBigMove = analysis.newsHasEvent && analysis.newsBigMove === true;

        const analysisTimeframes = normalizeAnalysisTimeframes(analysis.timeframe);
        const verifiedImage1 = visibleTimeframes.image1 || analysisTimeframes.image1;
        const verifiedImage2 = base64Data2 ? visibleTimeframes.image2 || analysisTimeframes.image2 : null;
        const verifiedTimeframes = new Set([verifiedImage1, verifiedImage2].filter((timeframe): timeframe is string => Boolean(timeframe)));
        const image1Timeframe = verifiedImage1 || 'Unclear';
        const image2Timeframe = verifiedImage2 || 'Unclear';
        analysis.timeframe = base64Data2
          ? `${image1Timeframe}/${image2Timeframe}`
          : image1Timeframe;

        let screenshotMarketPrice: string | null = chartHeaderData.image1Close;
        if (base64Data2) {
          const image1Minutes = timeframeMinutes(chartHeaderData.image1);
          const image2Minutes = timeframeMinutes(chartHeaderData.image2);
          screenshotMarketPrice = image1Minutes !== null && image2Minutes !== null
            ? image1Minutes <= image2Minutes ? chartHeaderData.image1Close : chartHeaderData.image2Close
            : null;
        }
        const modelEntry = normalizeVisiblePrice(analysis.entry);
        const modelScreenshotPrice = normalizeVisiblePrice(analysis.screenshotMarketPrice);
        const currentEntry = screenshotMarketPrice === null ? null : Number(screenshotMarketPrice);
        analysis.screenshotMarketPrice = screenshotMarketPrice || 'N/A';
        analysis.entry = screenshotMarketPrice || 'N/A';

        if (currentEntry === null) {
          analysis.trade = 'WAIT';
          analysis.stopLoss = 'N/A';
          analysis.tp1 = 'N/A';
          analysis.tp2 = 'N/A';
          analysis.tp3 = 'N/A';
          analysis.riskReward = 'N/A';
          analysis.warnings = `Entry blocked: the active candle C value was not clearly readable in the focused header of the lowest-timeframe chart. ${analysis.warnings || ''}`.trim();
        } else {
          const stopLossText = normalizeVisiblePrice(analysis.stopLoss);
          const stopLoss = stopLossText === null ? null : Number(stopLossText);
          const requestedDirection = String(analysis.trade || '').toUpperCase();
          const targetDirection = requestedDirection === 'BUY' || requestedDirection === 'SELL'
            ? requestedDirection
            : stopLoss !== null && stopLoss > currentEntry ? 'SELL' : 'BUY';
          const stopIsValid = stopLoss !== null && (targetDirection === 'BUY' ? stopLoss < currentEntry : stopLoss > currentEntry);

          if (!stopIsValid) {
            analysis.trade = 'WAIT';
            analysis.stopLoss = stopLossText || 'N/A';
            analysis.tp1 = 'N/A';
            analysis.tp2 = 'N/A';
            analysis.tp3 = 'N/A';
            analysis.riskReward = 'N/A';
            analysis.warnings = `Entry blocked: the chart-based Stop Loss is missing, equal to Entry, or on the wrong side of the current screenshot price. ${analysis.warnings || ''}`.trim();
          } else {
            analysis.stopLoss = stopLossText;
            const targets = calculateRTargets(targetDirection, currentEntry, stopLoss, analysis.instrument);
            analysis.tp1 = targets.tp1;
            analysis.tp2 = targets.tp2;
            analysis.tp3 = targets.tp3;
            analysis.riskReward = '1:3';
            if (modelEntry !== screenshotMarketPrice || modelScreenshotPrice !== screenshotMarketPrice) {
              analysis.warnings = `Entry corrected from the model's estimate to the focused OHLC C price ${screenshotMarketPrice}; all R targets were recalculated from this exact screenshot Entry and Stop Loss. ${analysis.warnings || ''}`.trim();
            }
          }
        }

        for (const field of ['trend', 'marketStructure', 'reasoning', 'warnings']) {
          if (typeof analysis[field] === 'string') {
            analysis[field] = sanitizeUnverifiedTimeframes(analysis[field], verifiedTimeframes)
              || 'Analysis is limited to what is clearly visible in the uploaded screenshot(s).';
          }
        }
        const modelTfStatus = String(analysis.tfStatus || '').toUpperCase();
        const bothTimeframesVerified = Boolean(base64Data2 && verifiedImage1 && verifiedImage2);
        analysis.tfStatus = bothTimeframesVerified && (modelTfStatus === 'ALIGNED' || modelTfStatus === 'CONFLICT')
          ? modelTfStatus
          : 'SINGLE';
        analysis.tfNote = analysis.tfStatus === 'ALIGNED'
          ? `The ${visibleTimeframes.image1} and ${visibleTimeframes.image2} screenshots show aligned directional structure.`
          : analysis.tfStatus === 'CONFLICT'
            ? `The ${visibleTimeframes.image1} and ${visibleTimeframes.image2} screenshots show conflicting directional structure.`
            : '';

        // Dual-timeframe safety: a conflict always blocks entry, whatever the analysis returns
        analysis.confidence = Math.min(80, Math.max(0, Number(analysis.confidence) || 0));
        if (analysis.tfStatus === 'CONFLICT') {
          if (String(analysis.trade || '').toUpperCase() !== 'WAIT') analysis.trade = 'WAIT';
          analysis.warnings = `The two timeframes disagree — entry blocked. ${analysis.warnings || ''}`;
        }
        if (analysis.confidence < 65 && String(analysis.trade || '').toUpperCase() !== 'WAIT') {
          analysis.trade = 'WAIT';
          analysis.warnings = `Confidence below 65 — setup is too weak to publish. ${analysis.warnings || ''}`;
        }
        const trade = String(analysis.trade || '').toUpperCase();
        const entryType = String(analysis.entryType || '').toUpperCase();
        analysis.entryType = trade === 'BUY'
          ? (entryType === 'IMMEDIATE BUY' || entryType === 'BUY STOP' ? entryType : 'BUY STOP')
          : trade === 'SELL'
            ? (entryType === 'IMMEDIATE SELL' || entryType === 'SELL STOP' ? entryType : 'SELL STOP')
            : 'WAITING';
      }

      const direction = String(analysis.trade || '').toUpperCase();
      const requestedEntryType = String(analysis.entryType || '').toUpperCase();
      const hasCompletedConfirmation = requestedEntryType === 'IMMEDIATE BUY' || requestedEntryType === 'IMMEDIATE SELL';

      if (direction === 'BUY' || direction === 'SELL') {
        if (!hasCompletedConfirmation) {
          analysis.entryType = direction === 'BUY' ? 'BUY STOP' : 'SELL STOP';
          analysis.status = Number(analysis.confidence) >= 65 ? 'PLANNED' : 'WAITING';
          analysis.triggerPrice = analysis.triggerPrice || analysis.resistance || analysis.support || '';
          analysis.warnings = `Waiting for a confirmed directional close beyond the visible breakout/breakdown trigger before entry. ${analysis.warnings || ''}`.trim();
        }
      } else {
        analysis.entryType = 'WAITING';
        analysis.status = 'WAITING';
      }


      res.json({ success: true, analysis });
    } catch (error) {
      const failure = classifyLegacyGeminiFailure(error);
      const errorName = error instanceof Error ? error.name.slice(0, 60) : 'UnknownError';
      console.error('[chart-analyzer] analysis request failed', {
        code: failure.code,
        providerStatus: failure.providerStatus,
        errorName,
        providerMessage: safeLegacyGeminiMessage(error),
        model: 'gemini-2.5-flash',
        retryAttempts: ['GeminiInvalidJsonError', 'GeminiIncompleteResponseError', 'GeminiSchemaValidationError'].includes(errorName) ? 1 : 0,
      });
      return res.status(failure.status).json({
        success: false,
        code: failure.code,
        error: 'Chart analysis is temporarily unavailable. Please try again later.',
      });
    }
  });
}
