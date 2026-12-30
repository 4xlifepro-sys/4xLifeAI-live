export const CHART_TIMEZONES = [
  ['UTC', 'UTC'],
  ['America/New_York', 'New York'],
  ['Europe/London', 'London'],
  ['Europe/Berlin', 'Berlin'],
  ['Asia/Dubai', 'Dubai'],
  ['Asia/Tokyo', 'Tokyo'],
  ['Australia/Sydney', 'Sydney'],
] as const;

export type ChartAppearance = {
  colorPresetVersion: number;
  chartType: 'candlestick' | 'line';
  colorByPreviousClose: boolean;
  showBody: boolean;
  bodyUp: string;
  bodyDown: string;
  showBorders: boolean;
  borderUp: string;
  borderDown: string;
  showWicks: boolean;
  wickUp: string;
  wickDown: string;
  precision: 'default' | 0 | 1 | 2 | 3 | 4 | 5 | 6;
  timezone: typeof CHART_TIMEZONES[number][0];
  showOhlc: boolean;
  showIndicatorLegend: boolean;
  scaleMode: 'normal' | 'logarithmic' | 'percentage';
  autoScale: boolean;
  showTime: boolean;
  background: string;
  showGrid: boolean;
  gridColor: string;
  showCrosshair: boolean;
  showTradeLines: boolean;
};

export const DEFAULT_CHART_APPEARANCE: ChartAppearance = {
  colorPresetVersion: 1,
  chartType: 'candlestick',
  colorByPreviousClose: false,
  showBody: true,
  bodyUp: '#2962ff',
  bodyDown: '#a3a7ad',
  showBorders: true,
  borderUp: '#131722',
  borderDown: '#131722',
  showWicks: true,
  wickUp: '#131722',
  wickDown: '#131722',
  precision: 'default',
  timezone: 'UTC',
  showOhlc: true,
  showIndicatorLegend: true,
  scaleMode: 'normal',
  autoScale: true,
  showTime: true,
  background: '#ffffff',
  showGrid: false,
  gridColor: '#e9ebee',
  showCrosshair: true,
  showTradeLines: true,
};

export function isLightChartBackground(color: string): boolean {
  const red = parseInt(color.slice(1, 3), 16);
  const green = parseInt(color.slice(3, 5), 16);
  const blue = parseInt(color.slice(5, 7), 16);
  return (red * 299 + green * 587 + blue * 114) / 1000 >= 150;
}

export function restoreChartAppearance(value: unknown): ChartAppearance {
  const result = { ...DEFAULT_CHART_APPEARANCE };
  if (!value || typeof value !== 'object') return result;
  const saved = value as Record<string, unknown>;
  for (const key of Object.keys(result) as (keyof ChartAppearance)[]) {
    const candidate = saved[key];
    const fallback = result[key];
    if (typeof fallback === 'boolean' && typeof candidate === 'boolean') Object.assign(result, { [key]: candidate });
    else if (typeof fallback === 'string' && key !== 'precision' && key !== 'timezone' && key !== 'scaleMode' && key !== 'chartType' && typeof candidate === 'string' && /^#[0-9a-f]{6}$/i.test(candidate)) Object.assign(result, { [key]: candidate });
  }
  if (saved.colorPresetVersion !== 1) {
    for (const key of ['bodyUp', 'bodyDown', 'borderUp', 'borderDown', 'wickUp', 'wickDown', 'background', 'gridColor', 'showBody', 'showBorders', 'showWicks', 'showGrid'] as const) {
      Object.assign(result, { [key]: DEFAULT_CHART_APPEARANCE[key] });
    }
  }
  if (saved.chartType === 'candlestick' || saved.chartType === 'line') result.chartType = saved.chartType;
  if (saved.precision === 'default' || (typeof saved.precision === 'number' && Number.isInteger(saved.precision) && saved.precision >= 0 && saved.precision <= 6)) result.precision = saved.precision as ChartAppearance['precision'];
  if (CHART_TIMEZONES.some(([timezone]) => timezone === saved.timezone)) result.timezone = saved.timezone as ChartAppearance['timezone'];
  if (saved.scaleMode === 'normal' || saved.scaleMode === 'logarithmic' || saved.scaleMode === 'percentage') result.scaleMode = saved.scaleMode;
  return result;
}
