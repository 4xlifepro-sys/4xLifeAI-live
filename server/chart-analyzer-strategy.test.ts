import assert from 'node:assert/strict';
import test from 'node:test';
import { createAnalysisProof, decideScreenshotStrategy, verifyAnalysisProof } from './chart-analyzer-strategy.js';

function priceAction(direction: 'BUY' | 'SELL', retestLevel: number, latestCandle = 'CLOSED') {
  return { pullback: direction === 'BUY' ? 'DOWN' : 'UP', retestLevel, rejection: direction === 'BUY' ? 'BULLISH' : 'BEARISH', stabilization: 'UNKNOWN', momentum: 'UNKNOWN', latestCandle, uncertainty: '' };
}

const bullishEvidence = {
  instrument: 'EURUSD',
  price: '105',
  charts: [
    { timeframe: '1H', swingHighs: [100, 107], swingLows: [95, 100], recentCandleRanges: [1, 1, 1] },
    { timeframe: '15M', swingHighs: [99, 102, 107, 110, 112], swingLows: [95, 100, 103, 104], recentCandleRanges: [1, 2, 1], priceAction: priceAction('BUY', 104) },
  ],
};

test('bullish pullback returns a structure-based BUY LIMIT with visible targets', () => {
  const result = decideScreenshotStrategy(bullishEvidence);
  assert.equal(result.trade, 'BUY');
  assert.equal(result.status, 'PLANNED');
  assert.equal(result.planStatus, 'APPROVED');
  assert.equal(result.orderType, 'BUY LIMIT');
  assert.equal(result.entryType, 'BUY LIMIT');
  assert.equal(result.entry, '104.00000');
  assert.equal(result.stopLoss, '102.00000');
  assert.equal(result.tp1, '107.00000');
  assert.equal(result.tp2, '110.00000');
  assert.equal(result.tp3, '112.00000');
  assert.equal(result.riskReward, '1:1.50');
  assert.equal(result.tp2RiskReward, '1:3.00');
  assert.equal(result.tp3RiskReward, '1:4.00');
  assert.equal(result.warnings, 'Stop was widened to the minimum safe distance.');
  assert.equal(result.support, '104.00000');
  assert.equal(result.resistance, '107.00000');
  assert.ok(result.confidence <= 80);
});

test('a gold SELL LIMIT with insufficient room after widening remains unapproved', () => {
  const result = decideScreenshotStrategy({
    instrument: 'XAUUSD',
    price: 105,
    charts: [
      { timeframe: 'H1', swingHighs: [110, 105], swingLows: [108, 103], recentCandleRanges: [1, 1, 1] },
      { timeframe: 'M15', swingHighs: [110, 106, 102, 99], swingLows: [108, 103, 100, 95], recentCandleRanges: [1, 2, 1], priceAction: priceAction('SELL', 106) },
    ],
  });
  assert.equal(result.trade, 'SELL');
  assert.equal(result.status, 'DIRECTIONAL_ONLY');
  assert.equal(result.planStatus, 'CANDIDATE');
  assert.equal(result.orderType, 'SELL LIMIT');
  assert.equal(result.entryType, 'SELL LIMIT');
  assert.equal(result.entry, '106.000');
  assert.equal(result.stopLoss, '113.000');
  assert.equal(result.tp1, '103.000');
  assert.equal(result.riskReward, '1:0.43');
  assert.equal(result.waitRule, 'TARGET_RR_BELOW_1_5');
  assert.match(result.warnings, /Stop was widened to the minimum safe distance\./);
  assert.equal(result.support, '103.000');
  assert.equal(result.resistance, '106.000');
});

test('the gold minimum widens a four-point SELL stop to seven and recalculates all ratios', () => {
  const result = decideScreenshotStrategy({
    instrument: 'XAUUSD',
    price: 3580,
    charts: [
      { timeframe: 'H1', swingHighs: [3620, 3610], swingLows: [3580, 3570], recentCandleRanges: [4] },
      { timeframe: 'M15', swingHighs: [3605, 3591], swingLows: [3580, 3575, 3569], recentCandleRanges: [4, 4, 4], priceAction: priceAction('SELL', 3591) },
    ],
  });
  assert.equal(result.planStatus, 'APPROVED');
  assert.equal(result.orderType, 'SELL LIMIT');
  assert.equal(result.entry, '3591.000');
  assert.equal(result.stopLoss, '3598.000');
  assert.equal(result.riskReward, '1:1.57');
  assert.equal(result.tp2RiskReward, '1:2.29');
  assert.equal(result.tp3RiskReward, '1:3.00');
  assert.match(result.warnings, /Stop was widened to the minimum safe distance\./);
});

test('the gold minimum widens a four-point BUY stop to seven', () => {
  const result = decideScreenshotStrategy({
    instrument: 'XAUUSD',
    price: 4022,
    charts: [
      { timeframe: 'H1', swingHighs: [3990, 4030], swingLows: [3980, 4000], recentCandleRanges: [4] },
      { timeframe: 'M15', swingHighs: [4028, 4040, 4050], swingLows: [4005, 4016], recentCandleRanges: [4, 4, 4], priceAction: priceAction('BUY', 4016) },
    ],
  });
  assert.equal(result.planStatus, 'APPROVED');
  assert.equal(result.orderType, 'BUY LIMIT');
  assert.equal(result.entry, '4016.000');
  assert.equal(result.stopLoss, '4009.000');
  assert.equal(result.riskReward, '1:1.71');
  assert.match(result.warnings, /Stop was widened to the minimum safe distance\./);
});

test('the gold stop widens from a 3.25-point structure stop to a 7.50-point floor', () => {
  const result = decideScreenshotStrategy({
    instrument: 'XAUUSD',
    price: 4022.435,
    charts: [
      { timeframe: '1H', swingHighs: [3990, 4030], swingLows: [3980, 4000], recentCandleRanges: [5] },
      { timeframe: '15M', swingHighs: [4018, 4030], swingLows: [4005, 4016], recentCandleRanges: [2, 3.25, 9.75], priceAction: priceAction('BUY', 4016) },
    ],
  });
  assert.equal(result.entry, '4016.000');
  assert.equal(result.stopLoss, '4008.500');
  assert.equal(result.tp1, '4018.000');
  assert.equal(result.riskReward, '1:0.27');
});

test('the wider stop rechecks the original nearest target instead of promoting TP2', () => {
  const result = decideScreenshotStrategy({
    ...bullishEvidence,
    charts: [bullishEvidence.charts[0], { ...bullishEvidence.charts[1], swingHighs: [99, 102, 106, 110] }],
  });
  assert.equal(result.trade, 'BUY');
  assert.equal(result.status, 'DIRECTIONAL_ONLY');
  assert.equal(result.waitRule, 'TARGET_RR_BELOW_1_5');
  assert.equal(result.entry, '104.00000');
  assert.equal(result.stopLoss, '102.00000');
  assert.equal(result.tp1, '106.00000');
  assert.equal(result.riskReward, '1:1.00');
  assert.equal(result.tp2RiskReward, '1:1.50');
  assert.match(result.warnings, /Do not publish or execute this plan\./);
});

test('the 4591 gold SELL keeps tentative structure levels when TP1 is below 1.5R', () => {
  const result = decideScreenshotStrategy({
    instrument: 'XAUUSD',
    price: 4591.23,
    charts: [
      { timeframe: 'H1', swingHighs: [4675, 4640, 4595], swingLows: [4580, 4570, 4567], recentCandleRanges: [8, 8, 8] },
      { timeframe: 'M15', swingHighs: [4675, 4640, 4595], swingLows: [4590, 4580, 4570], recentCandleRanges: [4, 4, 4], priceAction: priceAction('SELL', 4595) },
    ],
  });
  assert.equal(result.trade, 'SELL');
  assert.equal(result.status, 'DIRECTIONAL_ONLY');
  assert.equal(result.waitRule, 'TARGET_RR_BELOW_1_5');
  assert.equal(result.entryType, 'SELL LIMIT');
  assert.equal(result.entry, '4595.000');
  assert.equal(result.stopLoss, '4602.000');
  assert.equal(result.tp1, '4590.000');
  assert.equal(result.tp2, '4580.000');
  assert.equal(result.tp3, '4570.000');
  assert.equal(result.riskReward, '1:0.71');
  assert.equal(result.tp2RiskReward, '1:2.14');
  assert.equal(result.tp3RiskReward, '1:3.57');
  assert.equal(result.support, '4590.000');
  assert.equal(result.resistance, '4595.000');
});

test('a missing target keeps the real entry and stop but cannot invent TP1', () => {
  const result = decideScreenshotStrategy({
    instrument: 'XAUUSD',
    price: 105,
    charts: [
      { timeframe: '1H', swingHighs: [120, 115], swingLows: [112, 110], recentCandleRanges: [1] },
      { timeframe: '15M', swingHighs: [110, 108, 106], swingLows: [109, 108, 106.5], recentCandleRanges: [1, 1, 1], priceAction: priceAction('SELL', 106) },
    ],
  });
  assert.equal(result.trade, 'SELL');
  assert.equal(result.status, 'DIRECTIONAL_ONLY');
  assert.equal(result.waitRule, 'NO_VISIBLE_TARGET');
  assert.equal(result.entry, '106.000');
  assert.equal(result.stopLoss, '113.000');
  assert.equal(result.tp1, 'N/A');
  assert.equal(result.riskReward, 'N/A');
});

test('a structure stop already beyond the floor is retained without warning', () => {
  const result = decideScreenshotStrategy({
    ...bullishEvidence,
    price: '104.20',
    charts: [{ ...bullishEvidence.charts[0], swingHighs: [100, 107] }, { ...bullishEvidence.charts[1], recentCandleRanges: [0.2, 1, 1] }],
  });
  assert.equal(result.entry, '104.20000');
  assert.equal(result.stopLoss, '103.00000');
  assert.equal(result.riskReward, '1:2.33');
  assert.equal(result.warnings, '');
});

test('the forex stop rounds outward and a missing TP3 has no ratio', () => {
  const result = decideScreenshotStrategy({
    instrument: 'EURUSD',
    price: '1.07360',
    charts: [
      { timeframe: '1H', swingHighs: [1.0748, 1.0746], swingLows: [1.07395, 1.0738], recentCandleRanges: [0.0003] },
      { timeframe: '15M', swingHighs: [1.0747, 1.0744, 1.0737], swingLows: [1.0738, 1.0733, 1.0731], recentCandleRanges: [0.00011], priceAction: priceAction('SELL', 1.0737) },
    ],
  });
  assert.equal(result.entry, '1.07370');
  assert.equal(result.stopLoss, '1.07387');
  assert.equal(result.tp1, '1.07330');
  assert.equal(result.riskReward, '1:2.35');
  assert.equal(result.tp2RiskReward, '1:3.53');
  assert.equal(result.tp3, 'N/A');
  assert.equal(result.tp3RiskReward, undefined);
});

test('higher-timeframe bias remains primary during a lower-timeframe pullback', () => {
  const result = decideScreenshotStrategy({
    instrument: 'EURUSD',
    price: 105,
    charts: [
      { timeframe: '1H', swingHighs: [100, 105], swingLows: [95, 100], recentCandleRanges: [1, 1] },
      { timeframe: '15M', swingHighs: [110, 108, 106], swingLows: [106, 104, 102], recentCandleRanges: [0.5, 0.5] },
    ],
  });
  assert.equal(result.trade, 'BUY');
  assert.equal(result.tfStatus, 'CONFLICT');
  assert.match(result.warnings, /pullback or continuation evidence/i);
});

test('readable structure with unreadable price returns direction but no invented execution prices', () => {
  const result = decideScreenshotStrategy({ ...bullishEvidence, price: '' });
  assert.equal(result.trade, 'BUY');
  assert.equal(result.entry, 'N/A');
  assert.equal(result.stopLoss, 'N/A');
  assert.equal(result.tp1, 'N/A');
  assert.ok(result.confidence <= 12);
  assert.equal(result.waitRule, 'PRICE_UNREADABLE');
  assert.match(result.warnings, /screenshot price is unreadable/i);
});

test('flat or insufficient swing evidence returns WAIT with no fabricated levels', () => {
  const result = decideScreenshotStrategy({
    instrument: 'EURUSD',
    price: '1.0737',
    charts: [{ timeframe: '15', swingHighs: [1.075, 1.075], swingLows: [1.072, 1.072], recentCandleRanges: [0.001] }],
  });
  assert.equal(result.trade, 'WAIT');
  assert.equal(result.status, 'WAITING');
  assert.equal(result.support, '1.07200');
  assert.equal(result.resistance, '1.07500');
});

test('a distant gold BUY LIMIT is not approved when the wider stop leaves insufficient target room', () => {
  const result = decideScreenshotStrategy({
    instrument: 'XAUUSD',
    price: 4130.88,
    charts: [
      { timeframe: 'H1', swingHighs: [4095, 4110, 4133.7], swingLows: [4020, 4060, 4085.3], recentCandleRanges: [7, 8, 9] },
      { timeframe: 'M15', swingHighs: [4096, 4115, 4133.7], swingLows: [4021, 4050, 4085.3], recentCandleRanges: [3.5, 4, 4.5], priceAction: priceAction('BUY', 4085.3) },
    ],
  });
  assert.equal(result.trade, 'BUY');
  assert.equal(result.status, 'DIRECTIONAL_ONLY');
  assert.equal(result.planStatus, 'CANDIDATE');
  assert.equal(result.entryType, 'BUY LIMIT');
  assert.equal(result.screenshotMarketPrice, '4130.880');
  assert.equal(result.entry, '4085.300');
  assert.equal(result.stopLoss, '4078.300');
  assert.equal(result.tp1, '4095.000');
  assert.equal(result.riskReward, '1:1.39');
  assert.equal(result.waitRule, 'TARGET_RR_BELOW_1_5');
  assert.equal(result.support, '4085.300');
  assert.equal(result.resistance, '4133.700');
  assert.doesNotMatch(`${result.entry} ${result.stopLoss} ${result.tp1}`, /N\/A/);
});

test('a distant visible pullback remains a pending SELL LIMIT', () => {
  const result = decideScreenshotStrategy({
    instrument: 'XAUUSD',
    price: 4130.88,
    charts: [
      { timeframe: 'H1', swingHighs: [4230, 4200, 4180], swingLows: [4200, 4150, 4100], recentCandleRanges: [7, 8, 9] },
      { timeframe: 'M15', swingHighs: [4220, 4190, 4175], swingLows: [4200, 4150, 4100], recentCandleRanges: [3.5, 4, 4.5], priceAction: priceAction('SELL', 4175) },
    ],
  });
  assert.equal(result.trade, 'SELL');
  assert.equal(result.status, 'PLANNED');
  assert.equal(result.entryType, 'SELL LIMIT');
  assert.equal(result.entry, '4175.000');
  assert.equal(result.stopLoss, '4182.000');
  assert.equal(result.tp1, '4150.000');
  assert.equal(result.riskReward, '1:3.57');
});

test('a directional chart without a visible retest swing keeps levels unavailable', () => {
  const result = decideScreenshotStrategy({
    instrument: 'XAUUSD',
    price: 4130.88,
    charts: [{ timeframe: '15M', swingHighs: [4120, 4133, 4140], swingLows: [4131, 4132], recentCandleRanges: [3, 4, 5] }],
  });
  assert.equal(result.trade, 'BUY');
  assert.equal(result.status, 'DIRECTIONAL_ONLY');
  assert.equal(result.entry, 'N/A');
  assert.equal(result.waitRule, 'H1_M15_REQUIRED');
});

test('a closed bullish continuation can produce an immediate BUY', () => {
  const result = decideScreenshotStrategy({
    ...bullishEvidence, price: 104.2,
    charts: [{ ...bullishEvidence.charts[0], swingHighs: [100, 108] }, { ...bullishEvidence.charts[1], swingHighs: [99, 102, 108, 110, 112] }],
  });
  assert.equal(result.status, 'PLANNED');
  assert.equal(result.planStatus, 'APPROVED');
  assert.equal(result.orderType, 'BUY');
  assert.equal(result.entryType, 'IMMEDIATE BUY');
  assert.ok(result.confidence <= 80);
});

test('a closed bearish continuation can produce an immediate SELL', () => {
  const result = decideScreenshotStrategy({
    instrument: 'EURUSD', price: 105.8,
    charts: [
      { timeframe: 'H1', swingHighs: [110, 108], swingLows: [103.5, 103], recentCandleRanges: [1] },
      { timeframe: 'M15', swingHighs: [110, 106], swingLows: [108, 103, 100], recentCandleRanges: [1, 1, 1], priceAction: priceAction('SELL', 106) },
    ],
  });
  assert.equal(result.status, 'PLANNED');
  assert.equal(result.planStatus, 'APPROVED');
  assert.equal(result.orderType, 'SELL');
  assert.equal(result.entryType, 'IMMEDIATE SELL');
});

test('an immediate BUY does not require a pending retest level', () => {
  const result = decideScreenshotStrategy({
    ...bullishEvidence,
    price: 104.2,
    charts: [{ ...bullishEvidence.charts[0], swingHighs: [100, 109] }, { ...bullishEvidence.charts[1], swingHighs: [102, 108, 113], priceAction: { ...priceAction('BUY', 104, 'CLOSED'), retestLevel: null } }],
  });
  assert.equal(result.planStatus, 'APPROVED');
  assert.equal(result.orderType, 'BUY');
});

test('approved evidence proof is stable across instances and bound to evidence and user', () => {
  const sharedSecret = 'test-only-shared-analysis-proof-secret';
  const proof = createAnalysisProof(bullishEvidence, 'admin-1', sharedSecret);
  assert.ok(proof);
  assert.equal(verifyAnalysisProof(bullishEvidence, 'admin-1', proof, sharedSecret), true);
  assert.equal(verifyAnalysisProof(bullishEvidence, 'admin-1', proof, 'test-only-other-shared-analysis-proof-key'), false);
  assert.equal(verifyAnalysisProof(bullishEvidence, 'admin-2', proof, sharedSecret), false);
  const candidate = {
    ...bullishEvidence,
    charts: [bullishEvidence.charts[0], { ...bullishEvidence.charts[1], priceAction: { ...priceAction('BUY', 104), rejection: 'NONE' } }],
  };
  assert.equal(createAnalysisProof(candidate, 'admin-1', sharedSecret), null);
  assert.equal(verifyAnalysisProof(candidate, 'admin-1', proof, sharedSecret), false);
  assert.equal(verifyAnalysisProof(bullishEvidence, 'admin-1', 'invalid', sharedSecret), false);
  assert.equal(createAnalysisProof(bullishEvidence, 'admin-1', 'short'), null);
});

test('a pending entry is independently approved when immediate risk reward fails', () => {
  const result = decideScreenshotStrategy({ ...bullishEvidence, price: 104.2 });
  assert.equal(result.status, 'PLANNED');
  assert.equal(result.planStatus, 'APPROVED');
  assert.equal(result.orderType, 'BUY LIMIT');
  assert.equal(result.entry, '104.00000');
  assert.equal(result.riskReward, '1:1.50');
});

test('a pending entry can be approved without a closed immediate-entry candle', () => {
  const result = decideScreenshotStrategy({
    ...bullishEvidence,
    price: 104.2,
    charts: [bullishEvidence.charts[0], { ...bullishEvidence.charts[1], priceAction: { ...priceAction('BUY', 104), latestCandle: 'FORMING' } }],
  });
  assert.equal(result.planStatus, 'APPROVED');
  assert.equal(result.orderType, 'BUY LIMIT');
});

test('a forming candle cannot be treated as a confirmed immediate entry', () => {
  const result = decideScreenshotStrategy({
    ...bullishEvidence, price: 104.2,
    charts: [bullishEvidence.charts[0], { ...bullishEvidence.charts[1], priceAction: priceAction('BUY', 104, 'FORMING') }],
  });
  assert.notEqual(result.entryType, 'IMMEDIATE BUY');
});

test('a structural entry must be supported by visible continuation evidence', () => {
  const result = decideScreenshotStrategy({
    ...bullishEvidence,
    charts: [bullishEvidence.charts[0], { ...bullishEvidence.charts[1], priceAction: { ...priceAction('BUY', 104), rejection: 'NONE' } }],
  });
  assert.equal(result.status, 'DIRECTIONAL_ONLY');
  assert.equal(result.planStatus, 'CANDIDATE');
  assert.equal(result.orderType, 'BUY LIMIT');
  assert.equal(result.waitRule, 'PULLBACK_EVIDENCE_UNCLEAR');
  assert.equal(result.entry, '104.00000');
  assert.equal(result.stopLoss, '102.00000');
  assert.equal(result.tp1, '107.00000');
  assert.equal(result.tp2, '110.00000');
  assert.equal(result.tp3, '112.00000');
  assert.equal(result.riskReward, '1:1.50');
  assert.match(result.warnings, /tentative; do not publish or execute/i);
});

test('an unconfirmed SELL LIMIT retains tentative visible levels without approval', () => {
  const result = decideScreenshotStrategy({
    instrument: 'XAUUSD',
    price: 105,
    charts: [
      { timeframe: 'H1', swingHighs: [110, 105], swingLows: [108, 103], recentCandleRanges: [1] },
      { timeframe: 'M15', swingHighs: [110, 106, 102, 99], swingLows: [108, 103, 100, 95], recentCandleRanges: [1, 2, 1], priceAction: { ...priceAction('SELL', 106), rejection: 'UNKNOWN' } },
    ],
  });
  assert.equal(result.planStatus, 'CANDIDATE');
  assert.equal(result.status, 'DIRECTIONAL_ONLY');
  assert.equal(result.waitRule, 'PULLBACK_EVIDENCE_UNCLEAR');
  assert.equal(result.entry, '106.000');
  assert.equal(result.stopLoss, '113.000');
  assert.equal(result.tp1, '103.000');
  assert.equal(result.tp2, '100.000');
  assert.equal(result.tp3, '95.000');
  assert.equal(result.riskReward, '1:0.43');
  assert.equal(createAnalysisProof({ instrument: 'XAUUSD', price: 105, charts: [
    { timeframe: 'H1', swingHighs: [110, 105], swingLows: [108, 103], recentCandleRanges: [1] },
    { timeframe: 'M15', swingHighs: [110, 106, 102, 99], swingLows: [108, 103, 100, 95], recentCandleRanges: [1, 2, 1], priceAction: { ...priceAction('SELL', 106), rejection: 'UNKNOWN' } },
  ] }, 'admin-1', 'test-only-shared-analysis-proof-secret'), null);
});

test('an unconfirmed candidate with insufficient target room stays unapproved', () => {
  const result = decideScreenshotStrategy({
    ...bullishEvidence,
    charts: [bullishEvidence.charts[0], { ...bullishEvidence.charts[1], swingHighs: [99, 102, 106, 110], priceAction: { ...priceAction('BUY', 104), rejection: 'UNKNOWN' } }],
  });
  assert.equal(result.planStatus, 'CANDIDATE');
  assert.equal(result.status, 'DIRECTIONAL_ONLY');
  assert.equal(result.tp1, '106.00000');
  assert.equal(result.riskReward, '1:1.00');
  assert.match(result.warnings, /less than 1.5R/);
});

test('a candidate does not invent targets when none are visible', () => {
  const result = decideScreenshotStrategy({
    instrument: 'XAUUSD', price: 105,
    charts: [
      { timeframe: '1H', swingHighs: [120, 115], swingLows: [112, 110], recentCandleRanges: [1] },
      { timeframe: '15M', swingHighs: [110, 108, 106], swingLows: [109, 108, 106.5], recentCandleRanges: [1, 1, 1], priceAction: { ...priceAction('SELL', 106), rejection: 'UNKNOWN' } },
    ],
  });
  assert.equal(result.planStatus, 'CANDIDATE');
  assert.equal(result.stopLoss, '113.000');
  assert.equal(result.tp1, 'N/A');
  assert.equal(result.tp2, 'N/A');
  assert.equal(result.tp3, 'N/A');
  assert.equal(result.riskReward, 'N/A');
  assert.match(result.warnings, /no visible target/i);
});

test('an invented or wrong-side entry cannot be approved', () => {
  for (const level of [103.5, 106]) {
    const result = decideScreenshotStrategy({
      ...bullishEvidence,
      charts: [bullishEvidence.charts[0], { ...bullishEvidence.charts[1], priceAction: priceAction('BUY', level) }],
    });
    assert.equal(result.status, 'DIRECTIONAL_ONLY');
    assert.equal(result.waitRule, 'PULLBACK_LEVEL_UNAVAILABLE');
  }
});

test('a valid identified structural retest need not be the nearest swing', () => {
  const result = decideScreenshotStrategy({
    ...bullishEvidence,
    charts: [bullishEvidence.charts[0], { ...bullishEvidence.charts[1], priceAction: priceAction('BUY', 103) }],
  });
  assert.equal(result.entry, '103.00000');
  assert.equal(result.entryType, 'BUY LIMIT');
});

test('an unidentifiable instrument cannot yield an approved order', () => {
  const result = decideScreenshotStrategy({ ...bullishEvidence, instrument: '' });
  assert.equal(result.status, 'DIRECTIONAL_ONLY');
  assert.equal(result.waitRule, 'INSTRUMENT_UNREADABLE');
});

test('H1 and M15 are both required even when one screenshot is readable', () => {
  const result = decideScreenshotStrategy({ ...bullishEvidence, charts: [bullishEvidence.charts[1]] });
  assert.equal(result.status, 'DIRECTIONAL_ONLY');
  assert.equal(result.waitRule, 'H1_M15_REQUIRED');
});

test('the logged XAUUSD chart keeps its broader bearish H1 bias during an M15 bounce', () => {
  const result = decideScreenshotStrategy({
    instrument: 'XAUUSD',
    price: 3606.98,
    charts: [
      { timeframe: '1h', swingHighs: [3850.5, 3745.2, 3728.1, 3712.4, 3679.5, 3615.3, 3602.1], swingLows: [3630.1, 3621.5, 3641.8, 3625.3, 3585, 3566.2, 3586.4], recentCandleRanges: [12.5, 8.2, 15.4, 9.1, 11.3, 14.2, 10.5, 13.1, 9.8, 16.2], priceAction: { pullback: 'UP', retestLevel: 3585, rejection: 'NONE', stabilization: 'BULLISH', momentum: 'BULLISH', latestCandle: 'FORMING', uncertainty: '' } },
      { timeframe: '15', swingHighs: [3628.5, 3621, 3612.4, 3604.2, 3613.5], swingLows: [3572, 3594.1, 3582.5, 3588.1], recentCandleRanges: [6.2, 8.4, 5.1, 7.3, 9.2, 4.8, 6.5], priceAction: { pullback: 'UP', retestLevel: 3588.1, rejection: 'NONE', stabilization: 'BULLISH', momentum: 'BULLISH', latestCandle: 'FORMING', uncertainty: '' } },
    ],
  });
  assert.equal(result.trend, 'Bearish');
  assert.equal(result.trade, 'SELL');
  assert.equal(result.tfStatus, 'CONFLICT');
  assert.match(result.marketStructure, /1H: LH \+ HL; broader bearish/);
  assert.notEqual(result.planStatus, 'APPROVED');
  assert.equal(result.orderType, null);
});

test('the second logged XAUUSD reading cannot approve a bullish bounce as a bearish setup', () => {
  const evidence = {
    instrument: 'XAUUSD',
    price: 3606.98,
    charts: [
      { timeframe: '1h', swingHighs: [3850.5, 3790, 3745.2, 3712.1, 3680.4, 3615, 3610.5], swingLows: [3612, 3645.1, 3631.8, 3580, 3565.5, 3595, 3585], recentCandleRanges: [12.5, 8.2, 15.4, 9.1, 11.8, 14.2, 10.5, 13.1, 9.8, 12] },
      { timeframe: '15', swingHighs: [3648, 3631.5, 3623, 3618.5, 3614.2, 3610.8], swingLows: [3602, 3590.5, 3585.1, 3568.2, 3594, 3588.5], recentCandleRanges: [7.1, 9.4, 6.2, 8.5, 10.1, 5.8, 7.3, 8.9, 6.4, 11.2], priceAction: { pullback: 'UP', retestLevel: 3568.2, rejection: 'NONE', stabilization: 'BULLISH', momentum: 'BULLISH', latestCandle: 'FORMING', uncertainty: '' } },
    ],
  };
  const recorded = decideScreenshotStrategy(evidence);
  assert.equal(recorded.trade, 'SELL');
  assert.equal(recorded.waitRule, 'PULLBACK_EVIDENCE_UNCLEAR');
  assert.equal(recorded.entry, 'N/A');
  assert.notEqual(recorded.planStatus, 'APPROVED');

  const hypothetical = decideScreenshotStrategy({
    ...evidence,
    charts: [evidence.charts[0], { ...evidence.charts[1], priceAction: { ...evidence.charts[1].priceAction, retestLevel: 3610.8 } }],
  });
  assert.equal(hypothetical.planStatus, 'CANDIDATE');
  assert.equal(hypothetical.entry, '3610.800');
  assert.equal(hypothetical.waitRule, 'PULLBACK_EVIDENCE_UNCLEAR');
  assert.notEqual(hypothetical.status, 'PLANNED');
});

test('repeated H1 swing prices retain chronological order when the latest structure turns bullish', () => {
  const result = decideScreenshotStrategy({
    ...bullishEvidence,
    charts: [
      { timeframe: '1H', swingHighs: [120, 110, 120], swingLows: [100, 90, 95], recentCandleRanges: [1] },
      { timeframe: '15M', swingHighs: [110, 108], swingLows: [100, 98], recentCandleRanges: [1] },
    ],
  });
  assert.equal(result.trade, 'BUY');
  assert.match(result.marketStructure, /1H: HH \+ HL/);
});

test('repeated H1 swing prices retain chronological order when the latest structure turns bearish', () => {
  const result = decideScreenshotStrategy({
    ...bullishEvidence,
    charts: [
      { timeframe: '1H', swingHighs: [100, 110, 100], swingLows: [80, 90, 80], recentCandleRanges: [1] },
      bullishEvidence.charts[1],
    ],
  });
  assert.equal(result.trade, 'SELL');
  assert.match(result.marketStructure, /1H: LH \+ LL/);
});

test('broader bullish H1 swings remain bullish during a bearish M15 pullback', () => {
  const result = decideScreenshotStrategy({
    instrument: 'EURUSD',
    price: 105,
    charts: [
      { timeframe: '1H', swingHighs: [90, 95, 100, 105, 104], swingLows: [80, 85, 90, 95, 100], recentCandleRanges: [1] },
      { timeframe: '15M', swingHighs: [113, 111, 109], swingLows: [106, 104, 102], recentCandleRanges: [1, 1, 1], priceAction: priceAction('BUY', 104) },
    ],
  });
  assert.equal(result.trend, 'Bullish');
  assert.equal(result.trade, 'BUY');
  assert.match(result.marketStructure, /broader bullish/);
});

test('balanced broader H1 swings remain mixed rather than forcing a direction', () => {
  const result = decideScreenshotStrategy({
    ...bullishEvidence,
    charts: [
      { timeframe: '1H', swingHighs: [110, 108, 106, 104, 102], swingLows: [90, 92, 94, 96, 98], recentCandleRanges: [1] },
      bullishEvidence.charts[1],
    ],
  });
  assert.equal(result.trade, 'BUY');
  assert.equal(result.tfStatus, 'CONFLICT');
  assert.match(result.warnings, /H1 structure is mixed/);
  assert.doesNotMatch(result.marketStructure, /broader bearish|broader bullish/);
});

test('opposing H1 high and low trends remain mixed despite unequal swing counts', () => {
  const result = decideScreenshotStrategy({
    ...bullishEvidence,
    charts: [
      { timeframe: '1H', swingHighs: [120, 118, 116, 114, 112, 110, 108], swingLows: [90, 92, 94, 96], recentCandleRanges: [1] },
      bullishEvidence.charts[1],
    ],
  });
  assert.equal(result.trade, 'BUY');
  assert.equal(result.tfStatus, 'CONFLICT');
  assert.match(result.warnings, /H1 structure is mixed/);
  assert.doesNotMatch(result.marketStructure, /broader bearish|broader bullish/);
});

test('a confirmed recent bullish H1 structure is not overwritten by older declining swings', () => {
  const result = decideScreenshotStrategy({
    ...bullishEvidence,
    charts: [
      { timeframe: '1H', swingHighs: [120, 115, 110, 105, 107], swingLows: [100, 95, 90, 85, 87], recentCandleRanges: [1] },
      bullishEvidence.charts[1],
    ],
  });
  assert.equal(result.trend, 'Bullish');
  assert.equal(result.tfStatus, 'ALIGNED');
  assert.doesNotMatch(result.marketStructure, /broader bearish/);
});

test('mixed H1 LH plus HL with a bullish M15 pullback can approve a BUY LIMIT', () => {
  const result = decideScreenshotStrategy({
    ...bullishEvidence,
    charts: [
      { timeframe: '1H', swingHighs: [110, 108], swingLows: [98, 99], recentCandleRanges: [1, 1] },
      { timeframe: '15M', swingHighs: [99, 102, 107], swingLows: [95, 100, 103, 104], recentCandleRanges: [1, 1, 1], priceAction: priceAction('BUY', 104) },
    ],
  });
  assert.equal(result.tfStatus, 'CONFLICT');
  assert.equal(result.trade, 'BUY');
  assert.equal(result.status, 'PLANNED');
  assert.equal(result.planStatus, 'APPROVED');
  assert.equal(result.orderType, 'BUY LIMIT');
  assert.ok(Number(result.riskReward.split(':')[1]) >= 1.5);
  assert.match(result.warnings, /H1 structure is mixed/i);
  assert.ok(result.confidence <= 55);
});

test('a bullish H1 can evaluate a bearish M15 pullback as a pending BUY', () => {
  const result = decideScreenshotStrategy({
    ...bullishEvidence,
    price: 105,
    charts: [
      { timeframe: '1H', swingHighs: [100, 110], swingLows: [95, 100], recentCandleRanges: [1, 1] },
      { timeframe: '15M', swingHighs: [113, 111, 109], swingLows: [106, 104, 102], recentCandleRanges: [1, 1, 1], priceAction: priceAction('BUY', 104) },
    ],
  });
  assert.equal(result.trade, 'BUY');
  assert.equal(result.orderType, 'BUY LIMIT');
  assert.equal(result.planStatus, 'APPROVED');
  assert.match(result.warnings, /evaluate the H1 direction using M15 pullback evidence/i);
});

test('a bearish H1 can evaluate a bullish M15 pullback as a pending SELL', () => {
  const result = decideScreenshotStrategy({
    instrument: 'EURUSD',
    price: 105,
    charts: [
      { timeframe: '1H', swingHighs: [110, 108], swingLows: [103, 101], recentCandleRanges: [1, 1] },
      { timeframe: '15M', swingHighs: [102, 104, 106], swingLows: [95, 100, 102], recentCandleRanges: [1, 1, 1], priceAction: priceAction('SELL', 106) },
    ],
  });
  assert.equal(result.trade, 'SELL');
  assert.equal(result.orderType, 'SELL LIMIT');
  assert.equal(result.planStatus, 'APPROVED');
  assert.ok(Number(result.riskReward.split(':')[1]) >= 1.5);
});

test('mixed H1 without identifiable M15 direction does not invent a trade', () => {
  const result = decideScreenshotStrategy({
    instrument: 'XAUUSD',
    price: 3606.98,
    charts: [
      { timeframe: '1H', swingHighs: [3615, 3609], swingLows: [3590, 3593], recentCandleRanges: [3, 4] },
      { timeframe: '15M', swingHighs: [3608, 3607], swingLows: [3591, 3592], recentCandleRanges: [1, 1] },
    ],
  });
  assert.equal(result.trade, 'WAIT');
  assert.equal(result.status, 'WAITING');
  assert.equal(result.entry, 'N/A');
  assert.ok(result.waitRule === 'STRUCTURE_UNCLEAR' || result.waitRule === 'PULLBACK_EVIDENCE_UNCLEAR');
});
