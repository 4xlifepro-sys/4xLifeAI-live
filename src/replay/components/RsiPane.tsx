import { useEffect, useRef } from 'react';
import { ColorType, createChart, LineSeries, LineStyle, type IChartApi, type ISeriesApi, type UTCTimestamp } from 'lightweight-charts';
import type { IndicatorInstance, IndicatorPoint } from '../lib/indicators';
import { isLightChartBackground, type ChartAppearance } from '../lib/chartAppearance';

export function RsiPane({ indicator, appearance, points, firstTime, mainChart }: { indicator: IndicatorInstance; appearance: ChartAppearance; points: IndicatorPoint[]; firstTime?: number; mainChart: IChartApi | null }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const length = (indicator.params as { length: number }).length;

  useEffect(() => {
    if (!containerRef.current) return;
    const chart = createChart(containerRef.current, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: '#10120f' }, textColor: '#777d72', fontFamily: 'IBM Plex Mono, ui-monospace, monospace', fontSize: 9 },
      grid: { vertLines: { color: '#171a15' }, horzLines: { color: '#171a15' } },
      rightPriceScale: { borderColor: '#292c26', scaleMargins: { top: 0.12, bottom: 0.12 } },
      timeScale: { visible: false, rightOffset: 5, barSpacing: 9 },
      crosshair: { vertLine: { labelVisible: false } },
      handleScroll: { pressedMouseMove: true, horzTouchDrag: true },
      handleScale: { mouseWheel: true, pinch: true },
    });
    const series = chart.addSeries(LineSeries, { color: indicator.color, lineWidth: 2, priceLineVisible: false, lastValueVisible: true, autoscaleInfoProvider: () => ({ priceRange: { minValue: 0, maxValue: 100 } }) });
    series.createPriceLine({ price: 70, color: '#55452d', lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: '' });
    series.createPriceLine({ price: 30, color: '#55452d', lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: '' });
    chartRef.current = chart;
    seriesRef.current = series;
    return () => {
      chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
    };
  }, []);

  useEffect(() => {
    const lightBackground = isLightChartBackground(appearance.background);
    chartRef.current?.applyOptions({
      layout: { background: { type: ColorType.Solid, color: appearance.background }, textColor: lightBackground ? '#131722' : '#b1b8aa' },
      grid: { vertLines: { visible: appearance.showGrid, color: appearance.gridColor }, horzLines: { visible: appearance.showGrid, color: appearance.gridColor } },
      rightPriceScale: { borderColor: lightBackground ? '#e1e3e6' : '#292c26' },
    });
  }, [appearance]);

  useEffect(() => {
    const chart = chartRef.current;
    if (!mainChart || !chart) return;
    let syncing = false;
    const syncFromMain = () => {
      const range = mainChart.timeScale().getVisibleLogicalRange();
      if (!range || syncing) return;
      syncing = true;
      chart.timeScale().setVisibleLogicalRange(range);
      syncing = false;
    };
    const syncToMain = () => {
      const range = chart.timeScale().getVisibleLogicalRange();
      if (!range || syncing) return;
      syncing = true;
      mainChart.timeScale().setVisibleLogicalRange(range);
      syncing = false;
    };
    mainChart.timeScale().subscribeVisibleLogicalRangeChange(syncFromMain);
    chart.timeScale().subscribeVisibleLogicalRangeChange(syncToMain);
    syncFromMain();
    return () => {
      mainChart.timeScale().unsubscribeVisibleLogicalRangeChange(syncFromMain);
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(syncToMain);
    };
  }, [mainChart]);

  useEffect(() => {
    seriesRef.current?.applyOptions({ color: indicator.color });
    seriesRef.current?.setData(points.filter(point => point.time >= (firstTime ?? -Infinity)).map(point => point.value === null ? { time: point.time as UTCTimestamp } : { time: point.time as UTCTimestamp, value: point.value }));
    const range = mainChart?.timeScale().getVisibleLogicalRange();
    if (range) chartRef.current?.timeScale().setVisibleLogicalRange(range);
  }, [points, firstTime, indicator.color, mainChart]);

  return <section className={`rsi-pane${isLightChartBackground(appearance.background) ? ' rsi-pane--light' : ''}`} aria-label={`RSI ${length} pane`}><div className="rsi-pane-label"><span style={{ backgroundColor: indicator.color }} />RSI {length}<small>0 — 100</small></div><div ref={containerRef} className="rsi-chart" /></section>;
}
