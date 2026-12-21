import test from 'node:test';
import assert from 'node:assert/strict';
import { decide, decideAlways, decideForSite, tfMinutes, biasFrom } from './strategyDecision';

const r = (a: number, n: number) => Array.from({ length: n }, () => a);

// CASE A: Aug 5 gold, strong rally. Expect BUY LIMIT.
const caseA = {
  instrument: 'XAUUSD', price: 4173.165,
  charts: [
    { timeframe: 'H1', swingHighs: [4177, 4133, 4198], swingLows: [4028, 4006, 4027], recentCandleRanges: r(20, 20) },
    { timeframe: 'M15', swingHighs: [4123, 4197], swingLows: [4027, 4083, 4146, 4169], recentCandleRanges: r(9, 20) },
  ],
};
// CASE B: Jul 26 gold, bearish. Expect SELL LIMIT.
const caseB = {
  instrument: 'XAUUSD', price: 3949.87,
  charts: [
    { timeframe: 'H1', swingHighs: [4183, 4128, 4085, 4067, 4030, 4004], swingLows: [3938, 3909, 3927], recentCandleRanges: r(14, 20) },
    { timeframe: 'M15', swingHighs: [4030, 3999, 3985, 3957], swingLows: [3909, 3938, 3927], recentCandleRanges: r(5, 20) },
  ],
};
// CASE B-GEMINI: what Gemini really returned (only 2 swings per chart). Expect WAIT.
const caseBGemini = {
  instrument: 'XAUUSD', price: 3949.87,
  charts: [
    { timeframe: 'H1', swingHighs: [4068.5, 4008.2], swingLows: [3912.4, 3928.1], recentCandleRanges: r(14, 20) },
    { timeframe: 'M15', swingHighs: [4030.5, 3998.0], swingLows: [3922.5, 3930.2], recentCandleRanges: r(5, 20) },
  ],
};

test('timeframe aliases', () => {
  assert.equal(tfMinutes('H1'), 60); assert.equal(tfMinutes('1h'), 60); assert.equal(tfMinutes('M15'), 15);
  assert.equal(tfMinutes('15'), 15); assert.equal(tfMinutes('4H'), 240); assert.equal(tfMinutes('D'), 1440);
  assert.equal(tfMinutes('abc'), null);
});

test('A: BUY LIMIT with real levels', () => {
  const d = decide(caseA);
  assert.equal(d.trade, 'BUY'); assert.equal(d.entryType, 'LIMIT');
  const e = +d.entry, s = +d.stopLoss, t1 = +d.tp1;
  assert.ok(s < e && e < t1, 'level order');
  assert.ok((t1 - e) / (e - s) >= 1.5, 'R:R');
  assert.ok(d.confidence <= 80);
  assert.equal(d.tfStatus, 'ALIGNED');
});

test('B: SELL LIMIT with real levels', () => {
  const d = decide(caseB);
  assert.equal(d.trade, 'SELL'); assert.equal(d.entryType, 'LIMIT');
  const e = +d.entry, s = +d.stopLoss, t1 = +d.tp1;
  assert.ok(s > e && e > t1, 'level order');
  assert.ok((e - t1) / (s - e) >= 1.5, 'R:R');
});

test('B-GEMINI: thin swings give WAIT with a named rule', () => {
  const d = decide(caseBGemini);
  assert.equal(d.trade, 'WAIT'); assert.equal(d.waitRule, 'HTF_RANGE');
});

test('conflict gives WAIT', () => {
  const d = decide({ ...caseB, charts: [caseB.charts[0], caseA.charts[1]] });
  assert.equal(d.trade, 'WAIT');
});

test('same timeframe, bad pair, missing price', () => {
  assert.equal(decide({ ...caseB, charts: [caseB.charts[1], caseB.charts[1]] }).waitRule, 'SAME_TIMEFRAME');
  assert.equal(decide({ ...caseB, price: null }).waitRule, 'PRICE_UNREADABLE');
  assert.equal(decide({ ...caseB, charts: [{ ...caseB.charts[0], timeframe: 'D' }, { ...caseB.charts[1], timeframe: 'M1' }] }).waitRule, 'TIMEFRAME_PAIR_UNSUITABLE');
});

test('spike: market entry is blocked, a limit plan is still allowed with a warning', () => {
  const ranges = [...r(5, 17), 5, 5, 30];
  const d = decide({ ...caseB, price: 3956, charts: [caseB.charts[0], { ...caseB.charts[1], recentCandleRanges: ranges }] });
  assert.equal(d.trade, 'SELL'); assert.equal(d.entryType, 'LIMIT');
  assert.match(d.warnings, /very large candle/);
  assert.ok(d.confidence <= 80);
});

test('bias helper', () => {
  assert.equal(biasFrom([4177, 4133, 4198], [4028, 4006, 4027], 4173).bias, 'BULLISH');
  assert.equal(biasFrom([4068.5, 4008.2], [3912.4, 3928.1], 3949).bias, 'RANGE');
});

test('ALWAYS mode: Gemini 2-swing reading now gives a signal with a low strength and warnings', () => {
  const d = decideAlways(caseBGemini);
  assert.ok(d.trade === 'BUY' || d.trade === 'SELL');
  assert.ok(d.confidence <= 40);
  assert.ok(d.warnings.length > 0);
  assert.match(d.waitRule, /^FORCED:/);
  const e = +d.entry, s = +d.stopLoss, t1 = +d.tp1, t2 = +d.tp2, t3 = +d.tp3;
  if (d.trade === 'BUY') assert.ok(s < e && e < t1 && t1 < t2 && t2 < t3);
  else assert.ok(s > e && e > t1 && t1 > t2 && t2 > t3);
});

test('ALWAYS mode keeps a good strict plan unchanged', () => {
  assert.deepEqual(decideAlways(caseB), decide(caseB));
});

test('ALWAYS mode: conflict is flagged but still returns a signal', () => {
  const d = decideAlways({ ...caseB, charts: [caseB.charts[0], caseA.charts[1]] });
  assert.ok(d.trade === 'BUY' || d.trade === 'SELL');
  assert.match(d.warnings, /disagree/);
});

test('ALWAYS mode still refuses when nothing can be read', () => {
  assert.equal(decideAlways({ ...caseB, price: null }).trade, 'WAIT');
  assert.equal(decideAlways({ ...caseB, charts: [caseB.charts[1], caseB.charts[1]] }).trade, 'WAIT');
});

test('decideForSite uses always mode by default', () => {
  const d = decideForSite(caseBGemini);
  assert.ok(d.trade === 'BUY' || d.trade === 'SELL');
});
