// strategyDecision.ts
// THE JUDGE. Gemini only READS the screenshots. This file DECIDES.
// Pure function: no network, no Gemini, no database. Safe to test with plain numbers.
//
// Output field names match the existing AnalysisResult used by ChartAnalyzer.tsx,
// plus `waitRule` (the exact rule that produced WAIT) for logs and debugging.

export type ChartEvidence = {
  timeframe: string;            // label read from the chart: "H1", "1h", "M15", "15", "4H", "D"
  swingHighs: number[];         // OLDEST -> NEWEST, prices read from the axis
  swingLows: number[];          // OLDEST -> NEWEST
  recentCandleRanges: number[]; // high-low of the latest ~20 candles, in price units
};

export type Evidence = {
  instrument: string;
  price: number | null;         // from the right-axis last-price tag
  charts: ChartEvidence[];      // exactly 2 charts, any order
};

export type Decision = {
  instrument: string;
  timeframe: string;
  trend: string;
  marketStructure: string;
  support: string;
  resistance: string;
  trade: 'BUY' | 'SELL' | 'WAIT';
  entryType: 'MARKET' | 'LIMIT' | 'WAITING';
  entry: string;
  screenshotMarketPrice: string;
  stopLoss: string;
  tp1: string;
  tp2: string;
  tp3: string;
  riskReward: string;
  confidence: number;           // setup strength, server-calculated, max 80
  reasoning: string;
  warnings: string;
  tfStatus: 'ALIGNED' | 'CONFLICT' | 'SINGLE';
  tfNote: string;
  waitRule: string;             // 'NONE' for a trade, otherwise the exact rule code
};

// ---- Tunable rules (one place) -------------------------------------------
export const RULES = {
  minTfRatio: 3,          // higher/lower timeframe ratio allowed: 3x ...
  maxTfRatio: 24,         // ... to 24x
  minRR: 1.5,             // TP1 must pay at least 1.5R
  stopBufferRanges: 0.5,  // stop buffer = 0.5 x average lower-timeframe candle range
  minStopRanges: 1.5,     // stop must be at least 1.5 x average range (no noise stops)
  maxStopRanges: 10,      // and at most 10 x average range
  marketRangeRatio: 0.5,  // price within 0.5 x avg range of the level = market entry allowed
  maxEntryRanges: 15,     // a limit entry may sit at most 15 x avg range from price
  spikeMultiple: 3,       // a candle > 3x the average range in the last 3 = spike
  expiryCandles: 8,       // limit plan expires after 8 lower-timeframe candles
  maxStrength: 80,
  // ALWAYS-SIGNAL MODE (default). Set env SIGNAL_MODE=strict to bring back the WAIT / NO TRADE rules.
  alwaysSignal: !(typeof process !== 'undefined' && process.env && process.env.SIGNAL_MODE === 'strict'),
  forcedMaxStrength: 40,  // a forced signal can never show more than 40 setup strength
};

// ---- helpers ---------------------------------------------------------------
export function tfMinutes(label: string): number | null {
  const s = String(label ?? '').trim().toUpperCase().replace(/\s+/g, '');
  let m = s.match(/^M(\d+)$/); if (m) return +m[1];
  m = s.match(/^H(\d+)$/); if (m) return +m[1] * 60;
  m = s.match(/^D(\d*)$/); if (m) return (m[1] ? +m[1] : 1) * 1440;
  m = s.match(/^(\d+)(M|MIN)?$/); if (m) return +m[1];
  m = s.match(/^(\d+)H$/); if (m) return +m[1] * 60;
  m = s.match(/^(\d+)D$/); if (m) return +m[1] * 1440;
  return null;
}

export function tfLabel(min: number): string {
  if (min % 1440 === 0) return `${min / 1440}D`;
  if (min % 60 === 0) return `${min / 60}H`;
  return `${min}M`;
}

const sign = (x: number) => (x > 0 ? 1 : x < 0 ? -1 : 0);
const steps = (a: number[]) => a.slice(1).map((v, i) => sign(v - a[i]));
const share = (s: number[], v: number) => (s.length ? s.filter((x) => x === v).length / s.length : 0);
const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
const clean = (a: unknown): number[] =>
  (Array.isArray(a) ? a : []).map(Number).filter((n) => Number.isFinite(n) && n > 0);

function digits(instrument: string, price: number): number {
  const s = instrument.toUpperCase();
  if (s.includes('JPY')) return 3;
  if (s.startsWith('XAU') || s.startsWith('XAG') || price >= 1000) return 2;
  if (price >= 50) return 3;
  return 5;
}

function cluster(levels: number[], tol: number, pick: (c: number[]) => number): number[] {
  const s = [...levels].sort((a, b) => a - b);
  const out: number[] = [];
  let cur: number[] = [];
  for (const v of s) {
    if (cur.length && v - cur[cur.length - 1] > tol) { out.push(pick(cur)); cur = []; }
    cur.push(v);
  }
  if (cur.length) out.push(pick(cur));
  return out;
}

export type Bias = 'BULLISH' | 'BEARISH' | 'RANGE';

// Bias comes from the ORDERED swing lists, never from Gemini's own word for the trend.
export function biasFrom(highs: number[], lows: number[], price: number): { bias: Bias; note: string } {
  if (highs.length < 2 || lows.length < 2) return { bias: 'RANGE', note: 'too few swings to judge direction' };
  const hs = steps(highs), ls = steps(lows);
  const lastH = hs[hs.length - 1], lastL = ls[ls.length - 1];
  const top = Math.max(...highs), bottom = Math.min(...lows);
  const pos = top > bottom ? (price - bottom) / (top - bottom) : 0.5;
  if (lastH < 0 && lastL < 0) return { bias: 'BEARISH', note: 'lower highs and lower lows' };
  if (lastH > 0 && lastL > 0) return { bias: 'BULLISH', note: 'higher highs and higher lows' };
  if (highs.length >= 3 && share(hs, -1) >= 2 / 3 && pos <= 0.4)
    return { bias: 'BEARISH', note: 'mostly lower highs, price in the lower part of the range' };
  if (lows.length >= 3 && share(ls, 1) >= 2 / 3 && pos >= 0.6)
    return { bias: 'BULLISH', note: 'mostly higher lows, price in the upper part of the range' };
  return { bias: 'RANGE', note: 'mixed swings, no clear direction' };
}

// ---- the judge ---------------------------------------------------------------
export function decide(ev: Evidence): Decision {
  const instrument = String(ev.instrument ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
    .replace(/^(GOLD|GOLDUSD|XAUUSDM|XAU)$/, 'XAUUSD');
  const price = Number(ev.price);
  const base = (over: Partial<Decision>): Decision => ({
    instrument, timeframe: '', trend: 'Range', marketStructure: '', support: 'N/A', resistance: 'N/A',
    trade: 'WAIT', entryType: 'WAITING', entry: 'N/A', screenshotMarketPrice: 'Unavailable',
    stopLoss: 'N/A', tp1: 'N/A', tp2: 'N/A', tp3: 'N/A', riskReward: 'N/A', confidence: 15,
    reasoning: '', warnings: '', tfStatus: 'SINGLE', tfNote: '', waitRule: 'NONE', ...over,
  });
  const wait = (rule: string, reasoning: string, over: Partial<Decision> = {}) =>
    base({ waitRule: rule, reasoning, ...over });

  if (!Number.isFinite(price) || price <= 0)
    return wait('PRICE_UNREADABLE', 'The current price could not be read from the right-axis price tag, so no plan was built.');

  const d = digits(instrument, price);
  const f = (n: number) => n.toFixed(d);
  const priceText = f(price);

  const charts = (ev.charts ?? []).slice(0, 2).map((c) => ({
    tf: tfMinutes(c.timeframe), highs: clean(c.swingHighs), lows: clean(c.swingLows), ranges: clean(c.recentCandleRanges),
  }));
  if (charts.length !== 2 || charts.some((c) => c.tf == null))
    return wait('TIMEFRAME_UNREADABLE', 'The timeframe of one or both charts could not be read from the chart label.', { screenshotMarketPrice: priceText, entry: priceText });
  const [a, b] = charts as { tf: number; highs: number[]; lows: number[]; ranges: number[] }[];
  if (a.tf === b.tf)
    return wait('SAME_TIMEFRAME', 'Both screenshots show the same timeframe. Upload one higher and one lower timeframe.', { screenshotMarketPrice: priceText, entry: priceText });
  const [H, L] = a.tf > b.tf ? [a, b] : [b, a];
  const ratio = H.tf / L.tf;
  const pair = `${tfLabel(H.tf)}/${tfLabel(L.tf)}`;
  if (ratio < RULES.minTfRatio || ratio > RULES.maxTfRatio)
    return wait('TIMEFRAME_PAIR_UNSUITABLE', `The pair ${pair} is not a useful combination (ratio ${ratio.toFixed(1)}x).`, { timeframe: pair, screenshotMarketPrice: priceText, entry: priceText });

  const bH = biasFrom(H.highs, H.lows, price);
  const bL = biasFrom(L.highs, L.lows, price);
  const trendWord = (b: Bias) => (b === 'BULLISH' ? 'Bullish' : b === 'BEARISH' ? 'Bearish' : 'Range');

  const allHighs = [...H.highs, ...L.highs], allLows = [...H.lows, ...L.lows];
  const avg = mean(L.ranges);
  const tol = avg > 0 ? avg * 0.5 : price * 0.0005;
  const above = cluster(allHighs.filter((x) => x > price), tol, (c) => c[0]);
  const below = cluster(allLows.filter((x) => x < price), tol, (c) => c[c.length - 1]);
  const resistance = above.length ? f(above[0]) : 'N/A';
  const support = below.length ? f(below[below.length - 1]) : 'N/A';

  const common = {
    timeframe: pair, trend: trendWord(bH.bias), screenshotMarketPrice: priceText, entry: priceText,
    support, resistance,
    marketStructure: `${tfLabel(H.tf)}: ${bH.note}. ${tfLabel(L.tf)}: ${bL.note}.`,
  };
  const aligned = bH.bias !== 'RANGE' && bH.bias === bL.bias;
  const conflict = bH.bias !== 'RANGE' && bL.bias !== 'RANGE' && bH.bias !== bL.bias;
  const tfStatus: Decision['tfStatus'] = aligned ? 'ALIGNED' : conflict ? 'CONFLICT' : 'SINGLE';
  const tfNote = `${tfLabel(H.tf)} is ${trendWord(bH.bias).toLowerCase()}, ${tfLabel(L.tf)} is ${trendWord(bL.bias).toLowerCase()}.`;
  const withTf = { ...common, tfStatus, tfNote };

  if (bH.bias === 'RANGE')
    return wait('HTF_RANGE', `The ${tfLabel(H.tf)} chart shows no clear direction (${bH.note}). Wait for a clearer structure.`, withTf);
  if (conflict)
    return wait('TF_CONFLICT', `${tfNote} The two timeframes disagree, so wait for them to line up.`, withTf);
  if (bL.bias === 'RANGE')
    return wait('LTF_UNCLEAR', `${tfNote} The ${tfLabel(L.tf)} chart is not clear yet, so wait for confirmation.`, withTf);
  if (!(avg > 0) || L.ranges.length < 5)
    return wait('CANDLE_RANGE_MISSING', 'Candle sizes could not be read, so a safe stop cannot be sized.', withTf);

  const dir: 'BUY' | 'SELL' = bH.bias === 'BULLISH' ? 'BUY' : 'SELL';
  const last3 = L.ranges.slice(-3), rest = L.ranges.slice(0, -3);
  const spike = rest.length >= 5 && Math.max(...last3) > RULES.spikeMultiple * mean(rest);

  // Retest zone = nearest swing on the adverse side (L1) and the next one (L2).
  const adverse = dir === 'SELL' ? above : [...below].reverse(); // nearest first
  if (adverse.length < 2)
    return wait('NO_RETEST_ZONE', `Not enough visible swings ${dir === 'SELL' ? 'above' : 'below'} the price to build a retest zone and a stop.`, withTf);
  const [l1, l2] = adverse;
  const buf = avg * RULES.stopBufferRanges;
  const atLevel = Math.abs(l1 - price) <= avg * RULES.marketRangeRatio;

  type Plan = { entryType: 'MARKET' | 'LIMIT'; entry: number; stop: number; risk: number; targets: number[]; i1: number };
  type Fail = { rule: string; text: string };
  const attempt = (entryType: 'MARKET' | 'LIMIT'): Plan | Fail => {
    const entry = entryType === 'MARKET' ? price : (l1 + l2) / 2;
    const stop = dir === 'SELL' ? l2 + buf : l2 - buf;
    const risk = Math.abs(entry - stop);
    if (Math.abs(entry - price) > avg * RULES.maxEntryRanges)
      return { rule: 'ENTRY_TOO_FAR', text: 'The retest level is too far from the current price to plan an entry.' };
    if (risk < avg * RULES.minStopRanges)
      return { rule: 'STOP_TOO_TIGHT', text: 'The stop would be tighter than normal candle noise.' };
    if (risk > avg * RULES.maxStopRanges)
      return { rule: 'STOP_TOO_WIDE', text: 'The stop would be far wider than recent candle sizes, so the risk is too large.' };
    // Targets: visible swings on the profit side, nearest first. TP1 = first that pays >= 1.5R.
    const targets = dir === 'SELL'
      ? cluster(allLows.filter((x) => x < entry), tol, (c) => c[c.length - 1]).reverse()
      : cluster(allHighs.filter((x) => x > entry), tol, (c) => c[0]);
    const i1 = targets.findIndex((t) => Math.abs(t - entry) / risk >= RULES.minRR);
    if (i1 < 0)
      return { rule: 'RR_TOO_LOW', text: `No visible swing pays at least ${RULES.minRR}R from the planned entry, so there is no good trade yet.` };
    const t1 = targets[i1], t2 = targets[i1 + 1];
    const ordered = dir === 'BUY'
      ? stop < entry && entry < t1 && (t2 == null || t2 > t1)
      : stop > entry && entry > t1 && (t2 == null || t2 < t1);
    if (!ordered) return { rule: 'LEVEL_ORDER', text: 'The levels were not in a valid order, so no plan was built.' };
    return { entryType, entry, stop, risk, targets, i1 };
  };

  // A market entry is tried only when price is already at the level and no spike just printed.
  // If it fails (for example R:R too low), the limit plan is tried next.
  const order: ('MARKET' | 'LIMIT')[] = atLevel && !spike ? ['MARKET', 'LIMIT'] : ['LIMIT'];
  let plan: Plan | null = null;
  let fail: Fail = { rule: 'NO_PLAN', text: 'No valid plan.' };
  for (const t of order) {
    const p = attempt(t);
    if ('rule' in p) fail = p; else { plan = p; break; }
  }
  if (!plan) return wait(fail.rule, fail.text, withTf);
  const { entryType, entry, stop, targets, i1 } = plan;
  const risk = plan.risk;
  const rr = (t: number) => Math.abs(t - entry) / risk;
  const tp1 = targets[i1], tp2 = targets[i1 + 1], tp3 = targets[i1 + 2];
  const skipped = targets.slice(0, i1);

  // Setup strength (server-calculated, max 80).
  const fewSwings = [H.highs, H.lows, L.highs, L.lows].some((x) => x.length < 4);
  let strength = 20 + 20 + (fewSwings ? -10 : 10) + (rr(tp1) >= 2 ? 15 : 0) + (tp2 != null ? 10 : 0)
    + (entryType === 'MARKET' ? 5 : 0) - (spike ? 15 : 0);
  strength = Math.max(10, Math.min(RULES.maxStrength, strength));

  const expiryMin = RULES.expiryCandles * L.tf;
  const expiryText = expiryMin % 60 === 0 ? `${expiryMin / 60} hours` : `${expiryMin} minutes`;
  const warnings: string[] = [];
  if (entryType === 'LIMIT') warnings.push(`Planned, not active until price reaches ${f(entry)}. Cancel it after ${RULES.expiryCandles} ${tfLabel(L.tf)} candles (about ${expiryText}).`);
  if (skipped.length) warnings.push(`Nearer swing level${skipped.length > 1 ? 's' : ''} at ${skipped.map(f).join(', ')} may stall price before TP1.`);
  if (spike) warnings.push('A very large candle was seen recently, so expect fast moves and keep the stop in place.');
  if (fewSwings) warnings.push('Fewer than 4 swings were read on at least one chart, so treat the levels with extra care.');

  const word = dir === 'BUY' ? 'buy' : 'sell';
  const reasoning =
    `${tfNote} Both timeframes point the same way. ` +
    (entryType === 'LIMIT'
      ? `Price is not at a level yet, so the plan is a ${word} limit halfway into the retest zone (${f(Math.min(l1, l2))} to ${f(Math.max(l1, l2))}). `
      : `Price is already at the level (${f(l1)}), so a market ${word} is allowed. `) +
    `The stop sits beyond ${f(l2)} (${f(Math.abs(entry - stop))} away). TP1 ${f(tp1)} pays ${rr(tp1).toFixed(1)}R.` +
    (tp2 != null ? ` TP2 ${f(tp2)} pays ${rr(tp2).toFixed(1)}R.` : '');

  return base({
    ...withTf, trade: dir, entryType, entry: f(entry), stopLoss: f(stop),
    tp1: f(tp1), tp2: tp2 != null ? f(tp2) : 'N/A', tp3: tp3 != null ? f(tp3) : 'N/A',
    riskReward: `1:${rr(tp1).toFixed(1)}` + (tp2 != null ? `, 1:${rr(tp2).toFixed(1)}` : ''),
    confidence: strength, reasoning, warnings: warnings.join(' '), waitRule: 'NONE',
  });
}


// ---- ALWAYS-SIGNAL MODE ------------------------------------------------------
// Used when the strict judge says WAIT. It always returns BUY or SELL, EXCEPT when the screenshots
// cannot be read at all (no price, no timeframe, same timeframe twice): then there is nothing to base a signal on.
// It keeps three protections that keep a signal from being broken:
//   1) a stop loss always exists, 2) the levels are always in the correct order,
//   3) every bypassed strict rule is listed in the warnings and the setup strength stays low.
const TECHNICAL = ['PRICE_UNREADABLE', 'TIMEFRAME_UNREADABLE', 'SAME_TIMEFRAME', 'TIMEFRAME_PAIR_UNSUITABLE'];
const RULE_TEXT: Record<string, string> = {
  HTF_RANGE: 'the higher timeframe shows no clear direction',
  TF_CONFLICT: 'the two timeframes disagree',
  LTF_UNCLEAR: 'the lower timeframe is not clear yet',
  CANDLE_RANGE_MISSING: 'candle sizes could not be read',
  NO_RETEST_ZONE: 'there is no clean retest level',
  ENTRY_TOO_FAR: 'the retest level is far from price',
  STOP_TOO_TIGHT: 'a level-based stop would be very tight',
  STOP_TOO_WIDE: 'a level-based stop would be very wide',
  RR_TOO_LOW: 'no visible level pays 1.5R from the entry',
  LEVEL_ORDER: 'the planned levels were out of order',
};

export function decideAlways(ev: Evidence): Decision {
  const strict = decide(ev);
  if (strict.trade !== 'WAIT' || TECHNICAL.includes(strict.waitRule)) return strict;

  const price = Number(ev.price);
  const d = digits(strict.instrument, price);
  const f = (n: number) => n.toFixed(d);
  const cs = (ev.charts ?? []).slice(0, 2).map((c) => ({
    tf: tfMinutes(c.timeframe) as number, highs: clean(c.swingHighs), lows: clean(c.swingLows), ranges: clean(c.recentCandleRanges),
  }));
  const [H, L] = cs[0].tf > cs[1].tf ? [cs[0], cs[1]] : [cs[1], cs[0]];
  const bH = biasFrom(H.highs, H.lows, price), bL = biasFrom(L.highs, L.lows, price);
  const allHighs = [...H.highs, ...L.highs], allLows = [...H.lows, ...L.lows];
  const avg = mean(L.ranges) > 0 ? mean(L.ranges) : price * 0.001;
  const tol = avg * 0.5;

  // Direction: higher timeframe first, then lower timeframe, then the position inside the range.
  const sup = Math.max(...allLows.filter((x) => x < price), -Infinity);
  const res = Math.min(...allHighs.filter((x) => x > price), Infinity);
  let dir: 'BUY' | 'SELL';
  let why: string;
  if (bH.bias !== 'RANGE') { dir = bH.bias === 'BULLISH' ? 'BUY' : 'SELL'; why = `${tfLabel(H.tf)} is ${bH.bias.toLowerCase()} (${bH.note})`; }
  else if (bL.bias !== 'RANGE') { dir = bL.bias === 'BULLISH' ? 'BUY' : 'SELL'; why = `${tfLabel(L.tf)} is ${bL.bias.toLowerCase()} (${bL.note})`; }
  else if (Number.isFinite(sup) && Number.isFinite(res)) { dir = price - sup < res - price ? 'BUY' : 'SELL'; why = `price is in a range, closer to ${dir === 'BUY' ? 'support' : 'resistance'}`; }
  else { const all = [...allHighs, ...allLows]; dir = price >= mean(all) ? 'SELL' : 'BUY'; why = 'price is in a range'; }

  // Stop: beyond the first adverse swing that is at least 1.5 candles away; else a distance-based stop.
  const adverse = (dir === 'SELL'
    ? cluster(allHighs.filter((x) => x > price), tol, (c) => c[0])
    : cluster(allLows.filter((x) => x < price), tol, (c) => c[c.length - 1]).reverse()) as number[];
  const buf = avg * RULES.stopBufferRanges, minRisk = avg * RULES.minStopRanges, maxRisk = avg * RULES.maxStopRanges;
  let stop = NaN, stopNote = '';
  for (const sw of dir === 'SELL' ? adverse : adverse) {
    const cand = dir === 'SELL' ? sw + buf : sw - buf;
    if (Math.abs(cand - price) >= minRisk) { stop = cand; break; }
  }
  if (!Number.isFinite(stop)) { stop = dir === 'SELL' ? price + 2 * avg : price - 2 * avg; stopNote = 'No visible swing gave a safe stop, so the stop is a distance of 2 average candles.'; }
  if (Math.abs(stop - price) > maxRisk) { stop = dir === 'SELL' ? price + maxRisk : price - maxRisk; stopNote = 'The nearest swing stop was very far, so the stop was capped at 10 average candles.'; }
  const risk = Math.abs(stop - price);

  // Targets: nearest visible swings on the profit side. If there are none, use a clearly labeled estimate.
  const raw = dir === 'SELL'
    ? cluster(allLows.filter((x) => x < price), tol, (c) => c[c.length - 1]).reverse()
    : cluster(allHighs.filter((x) => x > price), tol, (c) => c[0]);
  const est = [1.5, 2.5, 3.5].map((m) => (dir === 'SELL' ? price - m * risk : price + m * risk));
  const tps: number[] = [], estimated: boolean[] = [];
  for (let i = 0; i < 3; i++) {
    const prev = tps[i - 1];
    const w = raw.find((x) => (prev == null || (dir === 'SELL' ? x < prev - tol : x > prev + tol)) && !tps.includes(x));
    if (w != null) { tps.push(w); estimated.push(false); raw.splice(raw.indexOf(w), 1); }
    else { tps.push(Math.max(est[i], 0.0001)); estimated.push(true); }
    if (prev != null && (dir === 'SELL' ? tps[i] >= prev : tps[i] <= prev)) { tps[i] = dir === 'SELL' ? prev - risk : prev + risk; estimated[i] = true; }
  }
  const rrs = tps.map((t) => Math.abs(t - price) / risk);

  // Level order is always enforced.
  const ok = dir === 'BUY' ? stop < price && price < tps[0] && tps[0] < tps[1] && tps[1] < tps[2]
                           : stop > price && price > tps[0] && tps[0] > tps[1] && tps[1] > tps[2];
  if (!ok) return strict;

  const warnings: string[] = [];
  if (RULE_TEXT[strict.waitRule]) warnings.push(`Lower-quality idea: ${RULE_TEXT[strict.waitRule]}.`);
  if (bH.bias !== 'RANGE' && bL.bias !== 'RANGE' && bH.bias !== bL.bias) warnings.push(`The timeframes disagree, so this is a counter-move idea. Use a small size.`);
  if (rrs[0] < RULES.minRR) warnings.push(`TP1 pays only ${rrs[0].toFixed(1)}R, below the 1.5R minimum.`);
  estimated.forEach((e, i) => { if (e) warnings.push(`TP${i + 1} is a distance estimate (${rrs[i].toFixed(1)}R), not a visible chart level.`); });
  if (stopNote) warnings.push(stopNote);
  warnings.push('Entry is at the current screenshot price, so check that price has not moved before you trade.');

  let strength = 15 + (bH.bias !== 'RANGE' ? 10 : 0) + (bH.bias !== 'RANGE' && bH.bias === bL.bias ? 10 : 0) + (rrs[0] >= RULES.minRR ? 5 : 0);
  strength = Math.max(10, Math.min(RULES.forcedMaxStrength, strength));
  const word = dir === 'BUY' ? 'buy' : 'sell';
  return {
    ...strict, trade: dir, entryType: 'MARKET', entry: f(price), stopLoss: f(stop),
    tp1: f(tps[0]), tp2: f(tps[1]), tp3: f(tps[2]),
    riskReward: rrs.map((r) => `1:${r.toFixed(1)}`).join(', '), confidence: strength,
    reasoning: `A ${word} idea: ${why}. The stop is ${f(risk)} away. This idea is weaker than a normal setup, and the setup strength shows that.`,
    warnings: warnings.join(' '), waitRule: `FORCED:${strict.waitRule}`,
  };
}

// The function the site should call.
export const decideForSite = (ev: Evidence): Decision => (RULES.alwaysSignal ? decideAlways(ev) : decide(ev));
