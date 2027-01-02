import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Eye, EyeOff, Maximize2, Minimize2, Minus, Plus, RotateCcw, Settings2, Trash2, ZoomIn, ZoomOut } from 'lucide-react';
import {
  CandlestickSeries,
  ColorType,
  createChart,
  CrosshairMode,
  LineSeries,
  LineStyle,
  LineType,
  PriceScaleMode,
  TickMarkType,
  type Time,
  type IChartApi,
  type ISeriesApi,
  type Logical,
  type UTCTimestamp,
} from 'lightweight-charts';
import type { Candle, ChartDrawing, PriceLevel, Timeframe, Trade } from '../domain';
import { DrawingLayer } from './DrawingLayer';
import { TradeLinesLayer, type TradeLevelsUpdate } from './TradeLinesLayer';
import type { DrawingTool } from '../lib/drawingEngine';
import { calculateBottomEmaSell, type BottomEmaSellSettings } from '../lib/bottomEmaSell';
import { calculateBollinger, calculateEma, calculateRsi, calculateSma, calculateVwap, indicatorName, type IndicatorInstance, type IndicatorPoint } from '../lib/indicators';
import { RsiPane } from './RsiPane';
import { isLightChartBackground, type ChartAppearance } from '../lib/chartAppearance';
import { createSessionRangesCalculator, type SessionRangesSettings } from '../lib/sessionRanges';
import { SessionRangesOverlay } from './SessionRangesOverlay';

const toChartTime = (time: number) => time as UTCTimestamp;

const showRecentCandles = (chart: IChartApi, candleCount: number) => {
  if (!candleCount) return;
  const visibleBars = Math.max(30, Math.min(120, candleCount + 8));
  const right = candleCount - 1 + Math.max(3, Math.round(visibleBars * 0.08));
  chart.timeScale().setVisibleLogicalRange({ from: right - visibleBars, to: right });
};

type GoldChartProps = {
  symbol: string;
  allowDrawings: boolean;
  sourceCandles: Candle[];
  appearance: ChartAppearance;
  active: boolean;
  candles: Candle[];
  indicatorCandles: Candle[];
  completedCandles: Candle[];
  indicators: IndicatorInstance[];
  onIndicatorVisibilityChange: (instanceId: string) => void;
  onIndicatorSettings: (indicator: IndicatorInstance) => void;
  onIndicatorRemove: (instanceId: string) => void;
  levels: PriceLevel[];
  trades: Trade[];
  lots: number;
  contractSize: number;
  drawings: ChartDrawing[];
  onDrawingsChange: Dispatch<SetStateAction<ChartDrawing[]>>;
  timeframe: Timeframe;
  pricePrecision: number;
  drawMode: boolean;
  onAddLevel: (price: number) => void;
  onTradeLevelsChange: (tradeId: string, updates: TradeLevelsUpdate) => void;
};

const toChartPoints = (points: IndicatorPoint[], firstTime = -Infinity) => points.filter(point => point.time >= firstTime).map(point => point.value === null ? { time: toChartTime(point.time) } : { time: toChartTime(point.time), value: point.value });

export function GoldChart({ symbol, allowDrawings, sourceCandles, appearance, active, candles, indicatorCandles, completedCandles, indicators, onIndicatorVisibilityChange, onIndicatorSettings, onIndicatorRemove, levels, trades, lots, contractSize, drawings, onDrawingsChange, timeframe, pricePrecision, drawMode, onAddLevel, onTradeLevelsChange }: GoldChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const lineRef = useRef<ISeriesApi<'Line'> | null>(null);
  const indicatorSeriesRef = useRef(new Map<string, ISeriesApi<'Line'>[]>());
  const priceLinesRef = useRef<ReturnType<ISeriesApi<'Candlestick'>['createPriceLine']>[]>([]);
  const sessionCalculatorsRef = useRef(new Map<string, ReturnType<typeof createSessionRangesCalculator>>());
  const backgroundClickRef = useRef<(() => void) | null>(null);
  const fitPendingRef = useRef(true);
  const onAddLevelRef = useRef(onAddLevel);
  const drawModeRef = useRef(drawMode);
  const activeToolRef = useRef<DrawingTool>('cursor');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [activeTool, setActiveTool] = useState<DrawingTool>('cursor');
  const [chartSize, setChartSize] = useState({ width: 0, height: 0 });
  const [chartRevision, setChartRevision] = useState(0);
  const [legendCollapsed, setLegendCollapsed] = useState(false);
  const bottomOverlays = useMemo(() => indicators.filter(indicator => indicator.id === 'bottomEmaSell' && indicator.visible).map(indicator => ({ indicator, settings: indicator.params as BottomEmaSellSettings, result: calculateBottomEmaSell(completedCandles, indicator.params as BottomEmaSellSettings) })), [indicators, completedCandles]);
  const visibleIndicators = useMemo(() => indicators.filter(indicator => indicator.visible), [indicators]);
  const indicatorPlots = useMemo(() => {
    const plots = new Map<string, IndicatorPoint[][]>();
    for (const indicator of visibleIndicators) {
      if (indicator.id === 'sessionRanges' || indicator.id === 'sessionTimeLines') continue;
      if (indicator.id === 'ema') plots.set(indicator.instanceId, [calculateEma(indicatorCandles, (indicator.params as { length: number }).length)]);
      else if (indicator.id === 'sma') plots.set(indicator.instanceId, [calculateSma(indicatorCandles, (indicator.params as { length: number }).length)]);
      else if (indicator.id === 'rsi') plots.set(indicator.instanceId, [calculateRsi(indicatorCandles, (indicator.params as { length: number }).length)]);
      else if (indicator.id === 'vwap') plots.set(indicator.instanceId, [calculateVwap(indicatorCandles, (indicator.params as { anchor: 'session' | 'week' | 'month' }).anchor)]);
      else if (indicator.id === 'bollinger') {
        const params = indicator.params as { length: number; stdDev: number };
        const bands = calculateBollinger(indicatorCandles, params.length, params.stdDev);
        plots.set(indicator.instanceId, [bands.middle, bands.upper, bands.lower]);
      } else {
        const overlay = bottomOverlays.find(item => item.indicator.instanceId === indicator.instanceId);
        plots.set(indicator.instanceId, [overlay?.result.ema ?? [], overlay?.result.bottom ?? []]);
      }
    }
    return plots;
  }, [visibleIndicators, indicatorCandles, bottomOverlays]);
  const sessionOverlays = useMemo(() => {
    const activeSessions = ['M1', 'M5', 'M15', 'M30', 'H1'].includes(timeframe) ? visibleIndicators.filter(indicator => indicator.id === 'sessionRanges' || indicator.id === 'sessionTimeLines') : [];
    const activeIds = new Set(activeSessions.map(indicator => indicator.instanceId));
    for (const id of sessionCalculatorsRef.current.keys()) if (!activeIds.has(id)) sessionCalculatorsRef.current.delete(id);
    return activeSessions.map(indicator => {
      const settings = indicator.id === 'sessionTimeLines' ? { ...(indicator.params as SessionRangesSettings), sessionTimeLines: true } : indicator.params as SessionRangesSettings;
      let calculate = sessionCalculatorsRef.current.get(indicator.instanceId);
      if (!calculate) { calculate = createSessionRangesCalculator(); sessionCalculatorsRef.current.set(indicator.instanceId, calculate); }
      return { indicator, settings, result: calculate(sourceCandles, settings) };
    });
  }, [sourceCandles, timeframe, visibleIndicators]);
  const rsiIndicators = visibleIndicators.filter(indicator => indicator.id === 'rsi');

  useEffect(() => {
    const syncFullscreenState = () => {
      const root = stageRef.current?.getRootNode();
      setIsFullscreen((root instanceof ShadowRoot ? root.fullscreenElement : document.fullscreenElement) === stageRef.current?.closest('.workspace'));
    };
    document.addEventListener('fullscreenchange', syncFullscreenState);
    return () => document.removeEventListener('fullscreenchange', syncFullscreenState);
  }, []);

  useEffect(() => { onAddLevelRef.current = onAddLevel; }, [onAddLevel]);
  useEffect(() => { drawModeRef.current = drawMode && activeTool === 'cursor'; }, [drawMode, activeTool]);
  useEffect(() => {
    activeToolRef.current = activeTool;
  }, [activeTool]);

  useEffect(() => {
    if (!containerRef.current) return;
    const chart = createChart(containerRef.current, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: '#10120f' },
        textColor: '#777d72',
        fontFamily: 'IBM Plex Mono, ui-monospace, monospace',
        fontSize: 11,
      },
      grid: { vertLines: { color: '#1b1e19' }, horzLines: { color: '#1b1e19' } },
      crosshair: { mode: CrosshairMode.Normal, vertLine: { color: '#9299a1', style: LineStyle.Dashed, labelBackgroundColor: '#32372e' }, horzLine: { color: '#9299a1', style: LineStyle.Dashed, labelBackgroundColor: '#32372e' } },
      rightPriceScale: { borderColor: '#292c26', scaleMargins: { top: 0.12, bottom: 0.08 } },
      timeScale: { borderColor: '#292c26', timeVisible: true, secondsVisible: false, rightOffset: 5, barSpacing: 9 },
      localization: { locale: 'en-US' },
      handleScroll: { mouseWheel: false, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: true },
      handleScale: { axisPressedMouseMove: true, mouseWheel: true, pinch: true },
    });
    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#39ff14', downColor: '#de5b56', borderVisible: false,
      wickUpColor: '#39ff14', wickDownColor: '#de5b56',
      priceFormat: { type: 'price', precision: pricePrecision, minMove: 1 / (10 ** pricePrecision) },
    });
    const lineSeries = chart.addSeries(LineSeries, {
      color: '#39ff14', lineWidth: 2, visible: false,
      priceFormat: { type: 'price', precision: pricePrecision, minMove: 1 / (10 ** pricePrecision) },
    });
    const syncChartSize = () => {
      const nextSize = { width: chart.timeScale().width(), height: Math.max(0, (containerRef.current?.clientHeight ?? 0) - chart.timeScale().height()) };
      setChartSize(current => current.width === nextSize.width && current.height === nextSize.height ? current : nextSize);
      setChartRevision(value => value + 1);
    };
    const resizeObserver = new ResizeObserver(syncChartSize);
    resizeObserver.observe(containerRef.current);
    chart.timeScale().subscribeVisibleLogicalRangeChange(syncChartSize);
    syncChartSize();
    chart.subscribeClick(parameter => {
      if (activeToolRef.current !== 'cursor') return;
      if (drawModeRef.current && parameter.point) {
        const price = candleSeries.coordinateToPrice(parameter.point.y);
        if (price !== null && Number.isFinite(price)) onAddLevelRef.current(price);
        return;
      }
      backgroundClickRef.current?.();
    });
    chartRef.current = chart;
    candleRef.current = candleSeries;
    lineRef.current = lineSeries;

    return () => {
      resizeObserver.disconnect();
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(syncChartSize);
      chart.remove();
      chartRef.current = null;
      candleRef.current = null;
      lineRef.current = null;
      indicatorSeriesRef.current.clear();
    };
  }, []);

  useEffect(() => {
    const series = candleRef.current;
    const chart = chartRef.current;
    if (!series || !chart) return;
    const firstIndex = indicatorCandles.findIndex(candle => candle.time === candles[0]?.time);
    series.setData(candles.map((candle, index) => {
      const previous = index ? candles[index - 1] : indicatorCandles[firstIndex - 1];
      const rising = appearance.colorByPreviousClose && previous ? candle.close >= previous.close : candle.close >= candle.open;
      return { ...candle, time: toChartTime(candle.time), color: appearance.chartType === 'line' || !appearance.showBody ? 'rgba(0,0,0,0)' : (rising ? appearance.bodyUp : appearance.bodyDown), borderColor: rising ? appearance.borderUp : appearance.borderDown, wickColor: rising ? appearance.wickUp : appearance.wickDown };
    }));
    lineRef.current?.setData(candles.map(candle => ({ time: toChartTime(candle.time), value: candle.close })));
    if (fitPendingRef.current && candles.length) {
      showRecentCandles(chart, candles.length);
      fitPendingRef.current = false;
    }
    setChartRevision(current => current + 1);
  }, [candles, indicatorCandles, appearance]);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const firstTime = candles[0]?.time ?? Infinity;
    const overlays = visibleIndicators.filter(indicator => indicator.id !== 'rsi' && indicator.id !== 'sessionRanges' && indicator.id !== 'sessionTimeLines');
    const activeIds = new Set(overlays.map(indicator => indicator.instanceId));
    for (const [instanceId, seriesList] of indicatorSeriesRef.current) {
      if (activeIds.has(instanceId)) continue;
      seriesList.forEach(series => chart.removeSeries(series));
      indicatorSeriesRef.current.delete(instanceId);
    }
    for (const indicator of overlays) {
      const lineCount = indicator.id === 'bollinger' ? 3 : indicator.id === 'bottomEmaSell' ? 2 : 1;
      let seriesList = indicatorSeriesRef.current.get(indicator.instanceId);
      if (!seriesList) {
        seriesList = Array.from({ length: lineCount }, (_, index) => chart.addSeries(LineSeries, { color: indicator.color, lineWidth: 2, lineType: indicator.id === 'bottomEmaSell' && index === 1 ? LineType.WithSteps : LineType.Simple, crosshairMarkerVisible: false, lastValueVisible: false, priceLineVisible: false }));
        indicatorSeriesRef.current.set(indicator.instanceId, seriesList);
      }
      seriesList.forEach((series, index) => {
        series.applyOptions({ color: indicator.color });
        series.setData(toChartPoints(indicatorPlots.get(indicator.instanceId)?.[index] ?? [], firstTime));
      });
    }
    setChartRevision(current => current + 1);
  }, [candles, visibleIndicators, indicatorPlots]);

  useEffect(() => {
    if (!candles.length) return;
    let frame = 0;
    let previous = '';
    const syncDrawingCoordinates = () => {
      const chart = chartRef.current;
      const series = candleRef.current;
      if (chart && series) {
        const first = candles[0];
        const fingerprint = [chart.timeScale().logicalToCoordinate(0 as Logical), chart.timeScale().logicalToCoordinate(1 as Logical), series.priceToCoordinate(first.close), series.priceToCoordinate(first.close + 1)]
          .map(value => value === null ? 'null' : value.toFixed(2)).join(':');
        if (fingerprint !== previous) {
          previous = fingerprint;
          setChartRevision(current => current + 1);
        }
      }
      frame = requestAnimationFrame(syncDrawingCoordinates);
    };
    frame = requestAnimationFrame(syncDrawingCoordinates);
    return () => cancelAnimationFrame(frame);
  }, [candles]);

  useEffect(() => {
    const chart = chartRef.current;
    const series = candleRef.current;
    if (!chart || !series) return;
    const formatTime = (time: Time, options: Intl.DateTimeFormatOptions) => {
      const date = typeof time === 'number' ? new Date(time * 1000) : typeof time === 'string' ? new Date(`${time}T00:00:00Z`) : new Date(Date.UTC(time.year, time.month - 1, time.day));
      return new Intl.DateTimeFormat('en-US', { ...options, timeZone: appearance.timezone }).format(date);
    };
    const lightBackground = isLightChartBackground(appearance.background);
    chart.applyOptions({
      layout: { background: { type: ColorType.Solid, color: appearance.background }, textColor: lightBackground ? '#131722' : '#b1b8aa' },
      rightPriceScale: { borderColor: lightBackground ? '#e1e3e6' : '#292c26', autoScale: appearance.autoScale, mode: appearance.scaleMode === 'logarithmic' ? PriceScaleMode.Logarithmic : appearance.scaleMode === 'percentage' ? PriceScaleMode.Percentage : PriceScaleMode.Normal },
      grid: { vertLines: { visible: appearance.showGrid, color: appearance.gridColor }, horzLines: { visible: appearance.showGrid, color: appearance.gridColor } },
      crosshair: { vertLine: { visible: appearance.showCrosshair, labelVisible: appearance.showCrosshair }, horzLine: { visible: appearance.showCrosshair, labelVisible: appearance.showCrosshair } },
      timeScale: { borderColor: lightBackground ? '#e1e3e6' : '#292c26', timeVisible: appearance.showTime, tickMarkFormatter: (time: Time, type: TickMarkType) => formatTime(time, type === TickMarkType.Year ? { year: 'numeric' } : type === TickMarkType.Month ? { month: 'short', year: '2-digit' } : type === TickMarkType.DayOfMonth ? { month: 'short', day: 'numeric' } : { hour: '2-digit', minute: '2-digit', hour12: false }) },
      localization: { timeFormatter: (time: Time) => formatTime(time, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }) },
    });
    const isLine = appearance.chartType === 'line';
    series.applyOptions({ borderVisible: !isLine && appearance.showBorders, wickVisible: !isLine && appearance.showWicks, lastValueVisible: !isLine, priceLineVisible: !isLine, autoscaleInfoProvider: isLine ? () => null : null });
    lineRef.current?.applyOptions({ visible: isLine, color: appearance.bodyUp });
    setChartRevision(value => value + 1);
  }, [appearance]);

  useEffect(() => {
    const priceFormat = { type: 'price' as const, precision: pricePrecision, minMove: 1 / (10 ** pricePrecision) };
    candleRef.current?.applyOptions({ priceFormat });
    lineRef.current?.applyOptions({ priceFormat });
  }, [pricePrecision]);

  useEffect(() => {
    const series = candleRef.current;
    if (!series) return;
    for (const line of priceLinesRef.current) series.removePriceLine(line);
    priceLinesRef.current = [];
    for (const level of levels) {
      priceLinesRef.current.push(series.createPriceLine({ price: level.price, color: level.color, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: level.label }));
    }
    for (const trade of trades) {
      if (!appearance.showTradeLines || trade.status === 'closed') continue;
      const entryLabel = `${trade.side.toUpperCase()} ${trade.orderKind === 'market' ? 'ENTRY' : trade.orderKind.toUpperCase()} · ${trade.remainingLots.toFixed(2)} LOT`;
      priceLinesRef.current.push(series.createPriceLine({ price: trade.status === 'pending' ? trade.orderPrice ?? trade.entryPrice : trade.entryPrice, color: trade.side === 'buy' ? '#39ff14' : '#de5b56', lineWidth: 1, lineStyle: LineStyle.Dotted, axisLabelVisible: true, title: entryLabel }));
      if (trade.stopLoss) priceLinesRef.current.push(series.createPriceLine({ price: trade.stopLoss, color: '#de5b56', lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: 'SL' }));
      if (trade.takeProfit) priceLinesRef.current.push(series.createPriceLine({ price: trade.takeProfit, color: '#39ff14', lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: 'TP' }));
    }
  }, [levels, trades, appearance.showTradeLines]);

  const zoomChart = (factor: number) => {
    const chart = chartRef.current;
    if (!chart || !candles.length) return;
    const timeScale = chart.timeScale();
    const range = timeScale.getVisibleLogicalRange();
    if (!range) return;
    const visibleBars = Math.min(5000, Math.max(5, (range.to - range.from) * factor));
    const center = (range.from + range.to) / 2;
    timeScale.setVisibleLogicalRange({ from: center - visibleBars / 2, to: center + visibleBars / 2 });
  };

  const scrollChart = (direction: -1 | 1) => {
    const timeScale = chartRef.current?.timeScale();
    const range = timeScale?.getVisibleLogicalRange();
    if (!timeScale || !range || !candles.length) return;
    const width = range.to - range.from;
    const from = Math.max(1 - width, Math.min(candles.length - 1, range.from + direction * Math.max(1, width * 0.25)));
    timeScale.setVisibleLogicalRange({ from, to: from + width });
  };

  const resetChartView = () => {
    const chart = chartRef.current;
    if (!chart) return;
    showRecentCandles(chart, candles.length);
    chart.priceScale('right').applyOptions({ autoScale: true });
  };

  const toggleFullscreen = async () => {
    const fullscreenTarget = stageRef.current?.closest('.workspace');
    if (!(fullscreenTarget instanceof HTMLElement)) return;
    try {
      const root = fullscreenTarget.getRootNode();
      if ((root instanceof ShadowRoot ? root.fullscreenElement : document.fullscreenElement) === fullscreenTarget) await document.exitFullscreen();
      else await fullscreenTarget.requestFullscreen();
    } catch {
      setIsFullscreen(false);
    }
  };

  const indicatorOverlay = (() => {
    const chart = chartRef.current;
    const series = candleRef.current;
    if (!bottomOverlays.length || !chart || !series || !candles.length) return null;
    const firstIndex = Math.max(0, completedCandles.findIndex(candle => candle.time >= candles[0].time));
    return <svg className="bottom-ema-overlay" width={chartSize.width} height={chartSize.height} aria-label="Bottom EMA Sell indicator signals">{bottomOverlays.map(({ indicator, settings, result }) => <g key={indicator.instanceId}>
      {result.dots.flatMap(dot => {
        const x = chart.timeScale().timeToCoordinate(toChartTime(dot.time));
        const y = series.priceToCoordinate(dot.value);
        return x === null || y === null || x < 0 || x > chartSize.width || y < 0 || y > chartSize.height ? [] : [<circle key={`dot:${dot.time}`} cx={x} cy={y} r={2.5} fill={indicator.color} />];
      })}
      {result.signals.filter(signal => signal.index + settings.boxBars >= firstIndex).flatMap(signal => {
        const x = chart.timeScale().logicalToCoordinate((signal.index - firstIndex) as Logical);
        const end = chart.timeScale().logicalToCoordinate((signal.index - firstIndex + settings.boxBars) as Logical);
        const entry = series.priceToCoordinate(signal.entry);
        const stop = series.priceToCoordinate(signal.stop);
        const target = series.priceToCoordinate(signal.target);
        if (x === null || end === null || entry === null || stop === null || target === null || end < 0 || x > chartSize.width) return [];
        return [<g key={`sell:${signal.time}`}>
          <rect x={Math.min(x, end)} y={Math.min(stop, entry)} width={Math.abs(end - x)} height={Math.abs(entry - stop)} fill="rgba(222,91,86,.18)" stroke="rgba(222,91,86,.55)" />
          <rect x={Math.min(x, end)} y={Math.min(target, entry)} width={Math.abs(end - x)} height={Math.abs(target - entry)} fill="rgba(0,150,136,.18)" stroke="rgba(0,150,136,.55)" />
          <rect x={x - 15} y={entry - 23} width={30} height={16} rx={3} fill="rgba(158,158,158,.8)" />
          <text x={x} y={entry - 12} textAnchor="middle" fill="#000" fontSize="10" fontFamily="IBM Plex Mono, monospace">sell</text>
        </g>];
      })}
    </g>)}</svg>;
  })();

  return (
    <div ref={stageRef} className="chart-stage">
      <div className="chart-main">
      <div ref={containerRef} className={`chart-canvas${activeTool !== 'cursor' || drawMode ? ' chart-canvas--draw' : ''}`} aria-label={`${symbol} ${appearance.chartType === 'line' ? 'line' : 'candlestick'} chart`} />
      {indicatorOverlay}
      {sessionOverlays.map(({ indicator, settings, result }) => <SessionRangesOverlay key={indicator.instanceId} chartRef={chartRef} seriesRef={candleRef} candles={candles} timeframe={timeframe} now={sourceCandles.at(-1)?.time ?? 0} width={chartSize.width} height={chartSize.height} settings={settings} result={result} linesOnly={indicator.id === 'sessionTimeLines'} />)}
      {appearance.showTradeLines && <TradeLinesLayer chartRef={chartRef} seriesRef={candleRef} trades={trades} width={chartSize.width} height={chartSize.height} pricePrecision={pricePrecision} interactive={activeTool === 'cursor' && !drawMode} onTradeLevelsChange={onTradeLevelsChange} />}
      {allowDrawings && <DrawingLayer active={active} chartRef={chartRef} seriesRef={candleRef} backgroundClickRef={backgroundClickRef} candles={candles} lots={lots} contractSize={contractSize} drawings={drawings} onDrawingsChange={onDrawingsChange} timeframe={timeframe} pricePrecision={pricePrecision} activeTool={activeTool} onActiveToolChange={setActiveTool} width={chartSize.width} height={chartSize.height} revision={chartRevision} />}
      {appearance.showIndicatorLegend && indicators.length > 0 && <div className="chart-indicator-legend" aria-label="Chart indicators">
        {!legendCollapsed && <div className="chart-indicator-list">{indicators.map(indicator => {
          const expectedTime = indicator.id === 'bottomEmaSell' ? completedCandles.at(-1)?.time : indicatorCandles.at(-1)?.time;
          const points = indicatorPlots.get(indicator.instanceId) ?? [];
          const values = (indicator.id === 'bollinger' ? points : points.slice(0, 1)).map(series => {
            const point = series.at(-1);
            return point && point.time === expectedTime && point.value !== null && Number.isFinite(point.value)
              ? point.value.toLocaleString('en-US', { minimumFractionDigits: indicator.id === 'rsi' ? 2 : pricePrecision, maximumFractionDigits: indicator.id === 'rsi' ? 2 : pricePrecision })
              : '—';
          });
          return <div className={`chart-indicator-entry${indicator.visible ? '' : ' is-hidden'}`} key={indicator.instanceId}>
            <span className="chart-indicator-name">{indicatorName(indicator)}{indicator.id === 'ema' || indicator.id === 'sma' ? ' close' : ''}</span>
            {indicator.visible && indicator.id !== 'sessionRanges' && indicator.id !== 'sessionTimeLines' && <span className="chart-indicator-value" style={{ color: indicator.color }}>{values.join('  ') || '—'}</span>}
            {indicator.visible && (indicator.id === 'sessionRanges' || indicator.id === 'sessionTimeLines') && !['M1', 'M5', 'M15', 'M30', 'H1'].includes(timeframe) && <span className="chart-indicator-value">M1–H1 only</span>}
            <span className="chart-indicator-actions">
              <button type="button" title={indicator.visible ? 'Hide indicator' : 'Show indicator'} aria-label={`${indicator.visible ? 'Hide' : 'Show'} ${indicatorName(indicator)} on chart`} aria-pressed={!indicator.visible} onClick={() => onIndicatorVisibilityChange(indicator.instanceId)}>{indicator.visible ? <Eye size={13} /> : <EyeOff size={13} />}</button>
              <button type="button" title="Indicator settings" aria-label={`${indicatorName(indicator)} chart settings`} onClick={() => onIndicatorSettings(indicator)}><Settings2 size={13} /></button>
              <button type="button" title="Remove indicator" aria-label={`Remove ${indicatorName(indicator)} from chart`} onClick={() => onIndicatorRemove(indicator.instanceId)}><Trash2 size={13} /></button>
            </span>
          </div>;
        })}</div>}
        <button type="button" className="chart-indicator-toggle" aria-label={legendCollapsed ? 'Show chart indicators' : 'Collapse chart indicators'} aria-expanded={!legendCollapsed} title={legendCollapsed ? 'Show chart indicators' : 'Collapse chart indicators'} onClick={() => setLegendCollapsed(value => !value)}>{legendCollapsed ? <><ChevronDown size={12} /><span>{indicators.length}</span></> : <ChevronUp size={12} />}</button>
      </div>}
      <div className="chart-navigation" role="group" aria-label="Chart navigation" style={{ left: chartSize.width / 2, top: Math.max(0, chartSize.height - 38) }}>
        <button type="button" title="Zoom out" aria-label="Zoom chart out" onClick={() => zoomChart(1.4)}><Minus size={14} /></button>
        <button type="button" title="Zoom in" aria-label="Zoom chart in" onClick={() => zoomChart(0.7)}><Plus size={14} /></button>
        <button type="button" title="Scroll to earlier candles" aria-label="Scroll chart left" onClick={() => scrollChart(-1)}><ChevronLeft size={14} /></button>
        <button type="button" title="Scroll to later candles" aria-label="Scroll chart right" onClick={() => scrollChart(1)}><ChevronRight size={14} /></button>
        <button type="button" title="Reset chart view" aria-label="Reset chart view" onClick={resetChartView}><RotateCcw size={13} /></button>
      </div>
      <div className="chart-zoom-controls" role="group" aria-label="Chart zoom controls">
        <button type="button" title="Zoom in" aria-label="Zoom in" onClick={() => zoomChart(0.7)}><ZoomIn size={15} /></button>
        <button type="button" title="Zoom out" aria-label="Zoom out" onClick={() => zoomChart(1.4)}><ZoomOut size={15} /></button>
        <button type="button" title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen chart'} aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen chart'} onClick={() => void toggleFullscreen()}>{isFullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}</button>
      </div>
      </div>
      {rsiIndicators.map(indicator => <RsiPane key={indicator.instanceId} indicator={indicator} appearance={appearance} points={indicatorPlots.get(indicator.instanceId)?.[0] ?? []} firstTime={candles[0]?.time} mainChart={chartRef.current} />)}
    </div>
  );
}
