import type { ChartEvidence, ScreenshotEvidence, VisibleLevelEvidence, VisiblePriceEvidence, VisiblePriceSource } from './chart-evidence-schema.js';

const PRICE_SOURCES = new Set<VisiblePriceSource>(['CANDLE_CLOSE', 'PRICE_MARKER', 'OTHER_VISIBLE', 'UNKNOWN']);
const TIMEFRAME_PATTERN = /^(?:1|2|3|4|5|6|8|10|12|15|20|30|45|60)M$|^(?:1|2|3|4|6|8|12)H$|^(?:1|2|3)D$|^1W$|^1MO$/;

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function safeText(value: unknown, maximum = 500): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim().slice(0, maximum);
  return text || null;
}

function safeTextList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string').map(item => item.trim().slice(0, 300)).filter(Boolean).slice(0, 20);
}

function normalizePrice(value: unknown): number | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  const price = Number(String(value).replace(/,/g, '').trim());
  return Number.isFinite(price) && price > 0 ? price : null;
}

function normalizeTimeframe(value: unknown): string | null {
  let timeframe = safeText(value, 16)?.toUpperCase().replace(/\s+/g, '') || null;
  if (!timeframe) return null;
  const platformFormat = timeframe.match(/^(M|H|D|W)(\d{1,2})$/);
  if (platformFormat) timeframe = `${platformFormat[2]}${platformFormat[1]}`;
  if (timeframe === 'MN1') timeframe = '1MO';
  if (timeframe === 'D1') timeframe = '1D';
  if (timeframe === 'W1') timeframe = '1W';
  if (!TIMEFRAME_PATTERN.test(timeframe)) return null;
  return timeframe;
}

function normalizeInstrument(value: unknown): string | null {
  const instrument = safeText(value, 32)?.toUpperCase().replace(/[^A-Z0-9]/g, '') || null;
  return instrument;
}

function normalizePriceSource(value: unknown): VisiblePriceSource {
  const source = String(value || '').trim().toUpperCase();
  return PRICE_SOURCES.has(source as VisiblePriceSource) ? source as VisiblePriceSource : 'UNKNOWN';
}

function normalizeChart(value: unknown, image: 1 | 2, issues: string[]): ChartEvidence {
  const chart = asRecord(value);
  const instrument = normalizeInstrument(chart.instrument);
  const timeframe = normalizeTimeframe(chart.timeframe);
  if (!instrument) issues.push(`Image ${image}: instrument is missing or unreadable.`);
  if (!timeframe) issues.push(`Image ${image}: timeframe is missing, unreadable, or invalid.`);

  const visiblePrices: VisiblePriceEvidence[] = [];
  if (Array.isArray(chart.visiblePrices) && chart.visiblePrices.length > 0) {
    for (const item of chart.visiblePrices.slice(0, 20)) {
      const price = asRecord(item);
      const value = normalizePrice(price.value);
      const source = normalizePriceSource(price.source);
      const visibleLabel = safeText(price.visibleLabel, 80);
      if (value === null || source === 'UNKNOWN') {
        issues.push(`Image ${image}: a visible price or its source is unclear.`);
        continue;
      }
      visiblePrices.push({ value, source, visibleLabel });
    }
  } else {
    issues.push(`Image ${image}: visible price evidence is missing.`);
  }
  if (Array.isArray(chart.visiblePrices) && chart.visiblePrices.length === 0) {
    issues.push(`Image ${image}: visible price evidence is missing.`);
  }

  const visibleLevels: VisibleLevelEvidence[] = [];
  if (Array.isArray(chart.visibleLevels)) {
    for (const item of chart.visibleLevels.slice(0, 30)) {
      const level = asRecord(item);
      const value = normalizePrice(level.value);
      if (value === null) {
        issues.push(`Image ${image}: a chart level is unclear and was omitted.`);
        continue;
      }
      visibleLevels.push({ kind: safeText(level.kind, 40), value });
    }
  }

  return {
    image,
    instrument,
    timeframe,
    visiblePrices,
    structure: safeText(chart.structure),
    visibleLevels,
    closedCandleEvidence: safeText(chart.closedCandleEvidence),
    uncertainties: safeTextList(chart.uncertainties),
    conflicts: safeTextList(chart.conflicts),
  };
}

function comparisonInstrument(value: string | null): string | null {
  if (!value) return null;
  if (['GOLD', 'GOLDUSD', 'XAU', 'XAUUSDM'].includes(value)) return 'XAUUSD';
  if (['SILVER', 'XAG'].includes(value)) return 'XAGUSD';
  return value;
}

export function validateChartEvidence(value: unknown): ScreenshotEvidence {
  const issues: string[] = [];
  const result = asRecord(value);
  const rawCharts = Array.isArray(result.charts) ? result.charts : [];
  if (rawCharts.length !== 2) issues.push('Gemini did not return evidence for both screenshots.');
  const first = normalizeChart(rawCharts[0], 1, issues);
  const second = normalizeChart(rawCharts[1], 2, issues);

  if (first.instrument && second.instrument && comparisonInstrument(first.instrument) !== comparisonInstrument(second.instrument)) {
    issues.push('The two screenshots show different instruments.');
  }
  if (first.timeframe && second.timeframe && first.timeframe === second.timeframe) {
    issues.push('The two screenshots show the same timeframe, so timeframe ordering cannot be verified.');
  }

  for (const [index, chart] of [first, second].entries()) {
    for (const conflict of chart.conflicts) issues.push(`Image ${index + 1}: ${conflict}`);
    for (const uncertainty of chart.uncertainties) issues.push(`Image ${index + 1}: ${uncertainty}`);
  }

  return { charts: [first, second], validationIssues: [...new Set(issues)] };
}
