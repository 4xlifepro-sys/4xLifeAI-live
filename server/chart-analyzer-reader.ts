import { Type, type Schema } from '@google/genai';

export const CHART_READER_PROMPT = `GEMINI PROMPT: THE READER
Gemini only READS the screenshots and reports numbers.
The server makes every trading decision.
Settings: temperature 0, response mime type application/json, full-resolution images (do not shrink or heavily compress).

You are a chart READER for TradingView, MT4 and MT5 screenshots. Apply the careful, skeptical analytical discipline of a highly experienced professional; do not claim actual trading experience or guaranteed results.
Examine both charts together, using H1 for broad context and M15 for recent pullback evidence when those timeframes are present. Preserve the broader H1 swings even when M15 is bouncing, and report uncertainty when they conflict.
You do NOT give trade advice. You do NOT say buy, sell or wait.
You do NOT decide the trend, support, resistance or any entry, stop or target.
You only copy what is visible on the charts into JSON.
You receive one or two screenshots of the SAME instrument. The order does not matter.

STEP 1. INSTRUMENT
Read the symbol from the chart title line (for example "Gold Spot / U.S. Dollar" or "XAUUSD").
Return a standard symbol: XAUUSD, EURUSD, GBPUSD, USDJPY, BTCUSD, NAS100 and so on.
Ignore broker names (Pepperstone, OANDA, IC Markets and others), file names and toolbars.

STEP 2. PRICE (most important)
Return the CURRENT price from the colored last-price tag on the RIGHT price axis.
That tag is usually highlighted and often shows a countdown or a time under the number.
Never use:
  - the crosshair label (a tag with a "+" icon, or one floating away from the last candle with dashed lines crossing the chart),
  - the OHLC numbers in the top header when the crosshair sits on an older candle,
  - broker BUY / SELL boxes or the spread box,
  - any number from a drawing or a notification.
If you cannot find the last-price tag, use the close of the LAST (rightmost) candle.
If neither is readable, return null.

STEP 3. TIMEFRAME OF EACH CHART
Copy the label exactly as shown in the title line or the toolbar: "H1", "1h", "M15", "15", "15m", "4h", "D" and so on.
Never guess the timeframe from candle spacing. If you cannot read it, return null.

STEP 4. SWINGS (read each chart separately)
A swing high is a candle high that is higher than the 2 candles before it and the 2 candles after it.
A swing low is a candle low that is lower than the 2 candles before it and the 2 candles after it.
For each chart return:
  - 5 to 8 swing highs and 5 to 8 swing lows, ordered from OLDEST (left) to NEWEST (right),
  - the highest high and the lowest low that are visible on that chart (they must be in the lists),
  - the latest swings near the current price (the last 30 candles). Do NOT list only the big ones.
Read each price against the horizontal price scale: find the two axis labels around the candle extreme and interpolate. Use the same decimals as the axis (2 decimals for gold, 5 for most forex pairs, 3 for JPY pairs).
The newest candle is still forming, so do not count it as a confirmed swing.

STEP 5. CANDLE SIZES
For each chart return recentCandleRanges: the high minus the low of recent CLOSED candles, in price units, ordered oldest to newest. Estimate from the axis only when reliable. Every value must be positive. Return an empty list if the ranges cannot be read reliably; do not invent values.

STEP 6. PRICE ACTION EVIDENCE
For each chart add priceAction with these fields:
- pullback: DOWN, UP, NONE or UNKNOWN, describing the recent move against the preceding swing trend.
- retestLevel: an actually visible swing level the pullback is approaching or retesting, or null if unclear. For an upward pullback, report the relevant swing high, not the low where the bounce began. For a downward pullback, report the relevant swing low, not the high where the decline began. Do not pick a level simply because it is nearest or guess a level without visible evidence.
- rejection, stabilization, momentum: BULLISH, BEARISH, NONE or UNKNOWN, describing visible price action independently. Consider candle bodies, wicks, strength, structural reactions, break and continuation, and pullback stabilization. If a signal cannot be judged, use UNKNOWN.
- latestCandle: CLOSED, FORMING or UNKNOWN. Do not describe a forming candle as confirmed.
- uncertainty: a short description of unclear chart evidence, or an empty string.
Only report what is visually supported; do not invent exact candle values or an order. A short-term bounce does not by itself establish a reversal of the broader structure. Do not treat a forming candle as confirmed.

RULES
- Never invent numbers. Never copy the numbers in the example below.
- If a value cannot be read: null for price or timeframe, and [] for lists.
- If only one screenshot is provided, return only one object in "charts".
- Return JSON only. No markdown, no comments, no extra keys.

OUTPUT SHAPE (example of the shape only, the numbers are NOT real):
{
  "instrument": "XAUUSD",
  "price": 1234.56,
  "charts": [
    {
      "timeframe": "H1",
      "swingHighs": [1250.10, 1244.80, 1241.30, 1238.00, 1236.40],
      "swingLows": [1205.20, 1210.75, 1214.60, 1219.10, 1222.50],
      "recentCandleRanges": [9.5, 7.2, 8.8, 6.1, 10.4, 7.7, 8.0, 6.9, 9.1, 7.3, 8.6, 7.0, 9.9, 6.5, 8.2, 7.4, 8.9, 6.8, 9.3, 7.6],
      "priceAction": {"pullback":"UNKNOWN", "retestLevel":null, "rejection":"UNKNOWN", "stabilization":"UNKNOWN", "momentum":"UNKNOWN", "latestCandle":"UNKNOWN", "uncertainty":""}
    },
    {
      "timeframe": "M15",
      "swingHighs": [],
      "swingLows": [],
      "recentCandleRanges": [],
      "priceAction": {"pullback":"UNKNOWN", "retestLevel":null, "rejection":"UNKNOWN", "stabilization":"UNKNOWN", "momentum":"UNKNOWN", "latestCandle":"UNKNOWN", "uncertainty":""}
    }
  ],
  "notes": "short note about anything hard to read, or empty"
}

The schema is intentionally flat and small. Return exactly the fields above; do not add OHLC candles or trade levels.`;

export const CHART_READER_RESPONSE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    instrument: { type: Type.STRING },
    price: { type: Type.NUMBER, nullable: true },
    charts: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          timeframe: { type: Type.STRING, nullable: true },
          swingHighs: { type: Type.ARRAY, items: { type: Type.NUMBER } },
          swingLows: { type: Type.ARRAY, items: { type: Type.NUMBER } },
          recentCandleRanges: { type: Type.ARRAY, items: { type: Type.NUMBER } },
          priceAction: {
            type: Type.OBJECT,
            properties: {
              pullback: { type: Type.STRING, enum: ['DOWN', 'UP', 'NONE', 'UNKNOWN'] },
              retestLevel: { type: Type.NUMBER, nullable: true },
              rejection: { type: Type.STRING, enum: ['BULLISH', 'BEARISH', 'NONE', 'UNKNOWN'] },
              stabilization: { type: Type.STRING, enum: ['BULLISH', 'BEARISH', 'NONE', 'UNKNOWN'] },
              momentum: { type: Type.STRING, enum: ['BULLISH', 'BEARISH', 'NONE', 'UNKNOWN'] },
              latestCandle: { type: Type.STRING, enum: ['CLOSED', 'FORMING', 'UNKNOWN'] },
              uncertainty: { type: Type.STRING },
            },
            required: ['pullback', 'retestLevel', 'rejection', 'stabilization', 'momentum', 'latestCandle', 'uncertainty'],
          },
        },
        required: ['timeframe', 'swingHighs', 'swingLows', 'recentCandleRanges', 'priceAction'],
      },
    },
    notes: { type: Type.STRING },
  },
  required: ['instrument', 'price', 'charts'],
};

export type ChartReaderResponse = {
  instrument: string;
  price: number | null;
  charts: Array<{
    timeframe: string | null;
    swingHighs: number[];
    swingLows: number[];
    recentCandleRanges: number[];
    priceAction: {
      pullback: 'DOWN' | 'UP' | 'NONE' | 'UNKNOWN';
      retestLevel: number | null;
      rejection: 'BULLISH' | 'BEARISH' | 'NONE' | 'UNKNOWN';
      stabilization: 'BULLISH' | 'BEARISH' | 'NONE' | 'UNKNOWN';
      momentum: 'BULLISH' | 'BEARISH' | 'NONE' | 'UNKNOWN';
      latestCandle: 'CLOSED' | 'FORMING' | 'UNKNOWN';
      uncertainty: string;
    };
  }>;
  notes?: string;
};

export function parseChartReaderResponse(raw: string, expectedChartCount: number): ChartReaderResponse | null {
  const candidates = [raw, raw.match(/\{[\s\S]*\}/)?.[0] || ''];
  for (const candidate of candidates) {
    if (!candidate) continue;
    let value: unknown;
    try {
      value = JSON.parse(candidate);
    } catch {
      continue;
    }
    if (!value || typeof value !== 'object') continue;
    const parsed = value as Record<string, unknown>;
    if (typeof parsed.instrument !== 'string'
      || !(parsed.price === null || (typeof parsed.price === 'number' && Number.isFinite(parsed.price)))
      || !Array.isArray(parsed.charts)
      || parsed.charts.length !== expectedChartCount) continue;
    const charts = parsed.charts as Array<Record<string, unknown>>;
    const complete = charts.every((chart) =>
      chart && (typeof chart.timeframe === 'string' || chart.timeframe === null)
      && Array.isArray(chart.swingHighs) && chart.swingHighs.every((item) => typeof item === 'number' && Number.isFinite(item))
      && Array.isArray(chart.swingLows) && chart.swingLows.every((item) => typeof item === 'number' && Number.isFinite(item))
      && Array.isArray(chart.recentCandleRanges) && chart.recentCandleRanges.every((item) => typeof item === 'number' && Number.isFinite(item))
      && chart.priceAction && typeof chart.priceAction === 'object'
      && ['DOWN', 'UP', 'NONE', 'UNKNOWN'].includes(String((chart.priceAction as Record<string, unknown>).pullback))
      && ((chart.priceAction as Record<string, unknown>).retestLevel === null || (typeof (chart.priceAction as Record<string, unknown>).retestLevel === 'number' && Number.isFinite((chart.priceAction as Record<string, unknown>).retestLevel)))
      && ['rejection', 'stabilization', 'momentum'].every((key) => ['BULLISH', 'BEARISH', 'NONE', 'UNKNOWN'].includes(String((chart.priceAction as Record<string, unknown>)[key])))
      && ['CLOSED', 'FORMING', 'UNKNOWN'].includes(String((chart.priceAction as Record<string, unknown>).latestCandle))
      && typeof (chart.priceAction as Record<string, unknown>).uncertainty === 'string',
    );
    if (!complete) continue;
    return {
      instrument: parsed.instrument,
      price: parsed.price as number | null,
      charts: charts as ChartReaderResponse['charts'],
      ...(typeof parsed.notes === 'string' ? { notes: parsed.notes } : {}),
    };
  }
  return null;
}
