const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

const source = fs.readFileSync('server.ts', 'utf8');
const section = (start, end) => source.slice(source.indexOf(start), source.indexOf(end));
const code = [
  section('function normalizeVisibleTimeframe', 'function normalizeAnalysisTimeframes'),
  section('function normalizeVisiblePrice', 'function timeframeMinutes'),
  section('async function readVisibleChartHeaderData', 'function parseForexFactoryEventUtc'),
].join('\n');
const javascript = ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
const warnings = [];
const reader = new Function('console', `${javascript}\nreturn readVisibleChartHeaderData;`)({ warn: message => warnings.push(message) });
const image = { mimeType: 'image/png', data: 'test' };
const ai = response => ({ models: { generateContent: async () => ({ text: response }) } });

(async () => {
  const both = await reader(ai(JSON.stringify({ image1: { timeframe: '15', close: '3,640.13' }, image2: { timeframe: '5', close: '3,639.54' } })), image, image);
  assert.deepEqual(both, { image1: '15M', image2: '5M', image1Close: '3640.13', image2Close: '3639.54' });
  assert.equal(warnings.length, 0);
  const missing = await reader(ai(JSON.stringify({ image1: { timeframe: '15', close: 'UNREADABLE' }, image2: { timeframe: '5', close: '3,639.54' } })), image, image);
  assert.equal(missing.image1Close, null);
  assert.match(warnings.pop(), /Image 1/);
  const failed = await reader({ models: { generateContent: async () => { throw new Error('private provider details'); } } }, image, image);
  assert.deepEqual(failed, { image1: null, image2: null, image1Close: null, image2Close: null });
  const warning = warnings.pop();
  assert.match(warning, /AI request failed/);
  assert.doesNotMatch(warning, /private provider details/);
  const invalid = await reader(ai('not json'), image, null);
  assert.equal(invalid.image1Close, null);
  assert.match(warnings.pop(), /not valid JSON/);
  console.log('Header reader checks passed.');
})().catch(error => { console.error(error); process.exitCode = 1; });
