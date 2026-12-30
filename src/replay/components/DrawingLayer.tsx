import { useEffect, useId, useMemo, useRef, useState, type Dispatch, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type SetStateAction } from 'react';
import { Brush, Check, ChevronLeft, ChevronRight, Crosshair, Eraser, Eye, EyeOff, Lock, Magnet, Minus, MousePointer2, Redo2, Ruler, Settings2, Square, Tags, Trash2, Type, Undo2, Unlock, X } from 'lucide-react';
import type { IChartApi, ISeriesApi, Logical } from 'lightweight-charts';
import { formatMoney, formatPrice, TIMEFRAMES, timeframeSeconds, type Candle, type ChartDrawing, type DrawingHandle, type DrawingLineStyle, type DrawingPoint, type Timeframe } from '../domain';
import { channelOffset, cloneDrawing, createDrawing, DEFAULT_DRAWING_COLOR, drawingColor, drawingDash, drawingHandles, drawingName, extendSegment, FIBONACCI_EXTENSIONS, FIBONACCI_RETRACEMENTS, isPositionDrawing, moveDrawing, positionTarget, requiredPointCount, resizeDrawing, type DrawingTool, type ScreenPoint } from '../lib/drawingEngine';

const ICT_LABELS = ['FVG', 'ORDER BLOCK', 'BREAKER', 'MITIGATION', 'BOS', 'CHOCH', 'MSS', 'BSL', 'SSL', 'EQH', 'EQL'];
const HISTORY_LIMIT = 100;

function DrawingToolIcon({ tool }: { tool: 'trend' | 'vertical' | 'ray' | 'extended' | 'channel' | 'fib' | 'fibExtension' | 'long' | 'short' }) {
  const points = (x1: number, y1: number, x2: number, y2: number) => <><circle cx={x1} cy={y1} r="1.5"/><circle cx={x2} cy={y2} r="1.5"/></>;
  return <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {tool === 'trend' && <><path d="M5 19 19 5"/>{points(5, 19, 19, 5)}</>}
    {tool === 'vertical' && <path d="M12 2v20"/>}
    {tool === 'ray' && <><path d="M5 19 21 3"/><circle cx="5" cy="19" r="1.5"/></>}
    {tool === 'extended' && <><path d="M2 22 22 2"/>{points(7, 17, 17, 7)}</>}
    {tool === 'channel' && <><path d="M3 16 16 3M8 21 21 8"/>{points(3, 16, 16, 3)}<circle cx="8" cy="21" r="1.5"/></>}
    {tool === 'fib' && <><path d="M3 4h18M3 8h18M3 12h18M3 16h18M3 20h18"/><path d="M5 4v16" strokeDasharray="2 2"/></>}
    {tool === 'fibExtension' && <><path d="M4 4h16M4 9h16M4 14h16M4 19h16"/><path d="m6 17 5-10 7 8" strokeDasharray="2 2"/></>}
    {(tool === 'long' || tool === 'short') && <><rect x="4" y="3" width="16" height="18" rx="1"/><path d="M4 12h16"/><path d={tool === 'long' ? 'm9 8 3-3 3 3M12 5v5' : 'm9 16 3 3 3-3M12 19v-5'}/></>}
  </svg>;
}

type ChartRef = { current: IChartApi | null };
type SeriesRef = { current: ISeriesApi<'Candlestick'> | null };

type DrawingLayerProps = {
  active: boolean;
  chartRef: ChartRef;
  seriesRef: SeriesRef;
  backgroundClickRef: { current: (() => void) | null };
  candles: Candle[];
  lots: number;
  contractSize: number;
  drawings: ChartDrawing[];
  onDrawingsChange: Dispatch<SetStateAction<ChartDrawing[]>>;
  timeframe: Timeframe;
  pricePrecision: number;
  activeTool: DrawingTool;
  onActiveToolChange: (tool: DrawingTool) => void;
  width: number;
  height: number;
  revision: number;
};

type Interaction = {
  kind: 'create';
  pointerId: number;
  clientX: number;
  clientY: number;
  moved: boolean;
  existingCount: number;
} | {
  kind: 'move' | 'resize';
  pointerId: number;
  clientX: number;
  clientY: number;
  moved: boolean;
  historyRecorded: boolean;
  id: string;
  original: ChartDrawing;
  origin: DrawingPoint;
  handle?: DrawingHandle;
};

type ContextMenu = { id: string; x: number; y: number };

export function DrawingLayer({ active, chartRef, seriesRef, backgroundClickRef, candles, lots, contractSize, drawings, onDrawingsChange, timeframe, pricePrecision, activeTool, onActiveToolChange, width, height, revision }: DrawingLayerProps) {
  const overlayRef = useRef<SVGSVGElement>(null);
  const toolbarId = useId();
  const toolbarRef = useRef<HTMLDivElement>(null);
  const drawingsRef = useRef(drawings);
  const draftPointsRef = useRef<DrawingPoint[]>([]);
  const interactionRef = useRef<Interaction | null>(null);
  const pastRef = useRef<ChartDrawing[][]>([]);
  const futureRef = useRef<ChartDrawing[][]>([]);
  const [horizontalLabelX, setHorizontalLabelX] = useState(80);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draftPoints, setDraftPoints] = useState<DrawingPoint[]>([]);
  const [previewPoint, setPreviewPoint] = useState<DrawingPoint | null>(null);
  const [magnet, setMagnet] = useState(true);
  const [showHidden, setShowHidden] = useState(false);
  const [toolbarHidden, setToolbarHidden] = useState(false);
  const [labelMenuOpen, setLabelMenuOpen] = useState(false);
  const [activeLabel, setActiveLabel] = useState(ICT_LABELS[0]);
  const [contextMenu, setContextMenu] = useState<ContextMenu | null>(null);
  const [propertyDraft, setPropertyDraft] = useState<ChartDrawing | null>(null);
  const [drawingError, setDrawingError] = useState('');
  const [, setHistoryRevision] = useState(0);
  drawingsRef.current = drawings;
  draftPointsRef.current = draftPoints;

  useEffect(() => {
    const toolbar = toolbarRef.current;
    if (!toolbar) {
      setHorizontalLabelX(46);
      return;
    }
    const updateLabelPosition = () => setHorizontalLabelX(toolbar.offsetLeft + toolbar.offsetWidth + 8);
    updateLabelPosition();
    const observer = new ResizeObserver(updateLabelPosition);
    observer.observe(toolbar);
    return () => observer.disconnect();
  }, [toolbarHidden]);

  const scopedDrawings = useMemo(() => drawings.filter(drawing => !drawing.timeframeOnly || !drawing.timeframe || drawing.timeframe === timeframe), [drawings, timeframe]);
  const selectedDrawing = scopedDrawings.find(drawing => drawing.id === selectedId);

  const resetDraft = () => {
    interactionRef.current = null;
    setDraftPoints([]);
    draftPointsRef.current = [];
    setPreviewPoint(null);
    setDrawingError('');
  };

  const selectTool = (tool: DrawingTool) => {
    resetDraft();
    setContextMenu(null);
    setLabelMenuOpen(false);
    onActiveToolChange(tool);
  };

  const commitDrawings = (next: ChartDrawing[], record = true) => {
    const current = drawingsRef.current;
    if (next === current) return;
    if (record) {
      pastRef.current = [...pastRef.current.slice(-(HISTORY_LIMIT - 1)), current];
      futureRef.current = [];
      setHistoryRevision(value => value + 1);
    }
    drawingsRef.current = next;
    onDrawingsChange(next);
  };

  const recordHistory = () => {
    pastRef.current = [...pastRef.current.slice(-(HISTORY_LIMIT - 1)), drawingsRef.current];
    futureRef.current = [];
    setHistoryRevision(value => value + 1);
  };

  const undo = () => {
    const previous = pastRef.current.pop();
    if (!previous) return;
    futureRef.current.push(drawingsRef.current);
    commitDrawings(previous, false);
    setSelectedId(null);
    setPropertyDraft(null);
    setContextMenu(null);
    resetDraft();
    setHistoryRevision(value => value + 1);
  };

  const redo = () => {
    const next = futureRef.current.pop();
    if (!next) return;
    pastRef.current.push(drawingsRef.current);
    commitDrawings(next, false);
    setSelectedId(null);
    setPropertyDraft(null);
    setContextMenu(null);
    resetDraft();
    setHistoryRevision(value => value + 1);
  };

  const deleteDrawing = (id: string) => {
    commitDrawings(drawingsRef.current.filter(drawing => drawing.id !== id));
    if (selectedId === id) setSelectedId(null);
    if (propertyDraft?.id === id) setPropertyDraft(null);
    setContextMenu(null);
  };

  const updateDrawing = (id: string, update: (drawing: ChartDrawing) => ChartDrawing, record = true) => {
    commitDrawings(drawingsRef.current.map(drawing => drawing.id === id ? update(drawing) : drawing), record);
  };

  const openProperties = (drawing: ChartDrawing) => {
    setSelectedId(drawing.id);
    setPropertyDraft(cloneDrawing(drawing));
    setContextMenu(null);
  };

  useEffect(() => {
    backgroundClickRef.current = () => {
      if (activeTool !== 'cursor') return;
      setSelectedId(null);
      setContextMenu(null);
      setLabelMenuOpen(false);
    };
    return () => { backgroundClickRef.current = null; };
  }, [activeTool, backgroundClickRef]);

  useEffect(() => {
    if (selectedId && !scopedDrawings.some(drawing => drawing.id === selectedId)) {
      setSelectedId(null);
      setPropertyDraft(null);
      setContextMenu(null);
    }
  }, [scopedDrawings, selectedId]);

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (!active) return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        if (event.shiftKey) redo(); else undo();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'y') {
        event.preventDefault();
        redo();
        return;
      }
      if (event.key === 'Escape') {
        if (propertyDraft) setPropertyDraft(null);
        else if (contextMenu) setContextMenu(null);
        else if (draftPoints.length) resetDraft();
        else {
          setSelectedId(null);
          setLabelMenuOpen(false);
          onActiveToolChange('cursor');
        }
      } else if ((event.key === 'Delete' || event.key === 'Backspace') && selectedId) {
        event.preventDefault();
        deleteDrawing(selectedId);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  });

  const timeAtLogical = (logical: number): number => {
    const interval = timeframeSeconds(timeframe);
    const index = Math.round(logical);
    const candle = candles[index];
    if (candle) return candle.time;
    return index < 0 ? candles[0].time + index * interval : candles[candles.length - 1].time + (index - candles.length + 1) * interval;
  };

  const pointFromPointer = (event: { clientX: number; clientY: number }, snap = magnet): DrawingPoint | null => {
    const overlay = overlayRef.current;
    const chart = chartRef.current;
    const series = seriesRef.current;
    if (!overlay || !chart || !series || !candles.length) return null;
    const bounds = overlay.getBoundingClientRect();
    const x = event.clientX - bounds.left;
    const y = event.clientY - bounds.top;
    if (x < 0 || x > chart.timeScale().width() || y < 0 || y > bounds.height - chart.timeScale().height()) return null;
    const logical = chart.timeScale().coordinateToLogical(x);
    let price: number | null = series.coordinateToPrice(y);
    if (logical === null || price === null || !Number.isFinite(price)) return null;
    const lower = Math.floor(logical);
    let time = timeAtLogical(lower) + (timeAtLogical(lower + 1) - timeAtLogical(lower)) * (logical - lower);
    if (snap) {
      const index = Math.round(logical);
      time = timeAtLogical(index);
      const candle = candles[index];
      if (candle) {
        let nearest: number = price;
        let distance = 10;
        for (const candidate of [candle.open, candle.high, candle.low, candle.close]) {
          const coordinate = series.priceToCoordinate(candidate);
          if (coordinate === null || Math.abs(coordinate - y) >= distance) continue;
          distance = Math.abs(coordinate - y);
          nearest = candidate;
        }
        price = nearest;
      }
    }
    return { time, price };
  };

  const pointToCoordinates = (point: DrawingPoint): ScreenPoint | null => {
    const chart = chartRef.current;
    const series = seriesRef.current;
    if (!chart || !series || !candles.length) return null;
    let lower = 0;
    let upper = candles.length - 1;
    while (lower < upper) {
      const middle = Math.floor((lower + upper) / 2);
      if (candles[middle].time < point.time) lower = middle + 1;
      else upper = middle;
    }
    let logical: number;
    if (point.time < candles[0].time) logical = (point.time - candles[0].time) / timeframeSeconds(timeframe);
    else if (point.time > candles[candles.length - 1].time) logical = candles.length - 1 + (point.time - candles[candles.length - 1].time) / timeframeSeconds(timeframe);
    else if (candles[lower].time === point.time || lower === 0) logical = lower;
    else logical = lower - 1 + (point.time - candles[lower - 1].time) / (candles[lower].time - candles[lower - 1].time);
    const logicalFloor = Math.floor(logical);
    const leftX = chart.timeScale().logicalToCoordinate(logicalFloor as Logical);
    const rightX = chart.timeScale().logicalToCoordinate((logicalFloor + 1) as Logical);
    const spacing = chart.timeScale().options().barSpacing;
    const x = leftX !== null && rightX !== null
      ? leftX + (rightX - leftX) * (logical - logicalFloor)
      : leftX !== null ? leftX + (logical - logicalFloor) * spacing
        : rightX !== null ? rightX - (logicalFloor + 1 - logical) * spacing : null;
    const y = series.priceToCoordinate(point.price);
    return x === null || y === null ? null : { x, y };
  };

  const capturePointer = (event: ReactPointerEvent<SVGElement>) => {
    event.preventDefault();
    event.stopPropagation();
    overlayRef.current?.setPointerCapture(event.pointerId);
  };

  const finishCreatedDrawing = (points: DrawingPoint[]) => {
    if (activeTool === 'cursor' || activeTool === 'crosshair') return;
    const drawing = createDrawing(activeTool, points, timeframe, activeTool === 'text' ? 'Text' : activeLabel);
    if (!drawing) {
      setDrawingError(activeTool === 'long' ? 'Long positions need a stop below entry.' : activeTool === 'short' ? 'Short positions need a stop above entry.' : 'Add the required points to finish this drawing.');
      setDraftPoints(points.slice(0, 1));
      return;
    }
    commitDrawings([...drawingsRef.current, drawing]);
    setSelectedId(drawing.id);
    resetDraft();
    onActiveToolChange('cursor');
    if (drawing.type === 'text') openProperties(drawing);
  };

  const startMove = (event: ReactPointerEvent<SVGGElement>, drawing: ChartDrawing) => {
    if (activeTool !== 'cursor' || drawing.id === '__preview__' || event.button !== 0) return;
    setSelectedId(drawing.id);
    setContextMenu(null);
    setPropertyDraft(null);
    if (drawing.locked) return;
    const origin = pointFromPointer(event, false);
    if (!origin) return;
    capturePointer(event);
    interactionRef.current = { kind: 'move', pointerId: event.pointerId, clientX: event.clientX, clientY: event.clientY, moved: false, historyRecorded: false, id: drawing.id, original: cloneDrawing(drawing), origin };
  };

  const startResize = (event: ReactPointerEvent<SVGCircleElement>, drawing: ChartDrawing, handle: DrawingHandle) => {
    if (activeTool !== 'cursor' || drawing.locked || event.button !== 0) return;
    const origin = pointFromPointer(event, false);
    if (!origin) return;
    capturePointer(event);
    setSelectedId(drawing.id);
    interactionRef.current = { kind: 'resize', pointerId: event.pointerId, clientX: event.clientX, clientY: event.clientY, moved: false, historyRecorded: false, id: drawing.id, original: cloneDrawing(drawing), origin, handle };
  };

  const openContextMenu = (event: ReactMouseEvent<SVGGElement>, drawing: ChartDrawing) => {
    if (activeTool !== 'cursor' || drawing.id === '__preview__') return;
    event.preventDefault();
    event.stopPropagation();
    const bounds = overlayRef.current?.getBoundingClientRect();
    const x = bounds ? event.clientX - bounds.left : 60;
    const y = bounds ? event.clientY - bounds.top : 60;
    setSelectedId(drawing.id);
    setPropertyDraft(null);
    setContextMenu({ id: drawing.id, x: Math.max(8, Math.min(x, width - 190)), y: Math.max(8, Math.min(y, height - 190)) });
  };

  const handlePointerDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (activeTool === 'cursor' || activeTool === 'crosshair' || event.button !== 0) return;
    const point = pointFromPointer(event);
    if (!point) return;
    capturePointer(event);
    setSelectedId(null);
    setPropertyDraft(null);
    setContextMenu(null);
    setDrawingError('');
    const existingCount = draftPointsRef.current.length;
    if (requiredPointCount(activeTool) === 1 && activeTool !== 'brush') {
      finishCreatedDrawing([point]);
      return;
    }
    if (!existingCount) {
      draftPointsRef.current = [point];
      setDraftPoints([point]);
    }
    setPreviewPoint(point);
    interactionRef.current = { kind: 'create', pointerId: event.pointerId, clientX: event.clientX, clientY: event.clientY, moved: false, existingCount };
  };

  const handlePointerMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    const interaction = interactionRef.current;
    if (!interaction) {
      if (activeTool !== 'cursor' && activeTool !== 'crosshair' && draftPointsRef.current.length) setPreviewPoint(pointFromPointer(event));
      return;
    }
    if (interaction.pointerId !== event.pointerId) return;
    if (Math.hypot(event.clientX - interaction.clientX, event.clientY - interaction.clientY) > 3) interaction.moved = true;
    const point = pointFromPointer(event, interaction.kind === 'move' ? false : magnet);
    if (!point) return;
    if (interaction.kind === 'create') {
      setPreviewPoint(point);
      if (activeTool === 'brush' && interaction.moved) {
        const path = draftPointsRef.current;
        const last = path[path.length - 1];
        if (!last || last.time !== point.time || last.price !== point.price) {
          const next = [...path, point];
          draftPointsRef.current = next;
          setDraftPoints(next);
        }
      }
      return;
    }
    if (!interaction.moved) return;
    if (!interaction.historyRecorded) {
      recordHistory();
      interaction.historyRecorded = true;
    }
    if (interaction.kind === 'move') {
      const moved = moveDrawing(interaction.original, point.time - interaction.origin.time, point.price - interaction.origin.price);
      updateDrawing(interaction.id, () => moved, false);
    } else if (interaction.handle) {
      const resized = resizeDrawing(interaction.original, interaction.handle, point);
      updateDrawing(interaction.id, () => resized, false);
    }
  };

  const handlePointerUp = (event: ReactPointerEvent<SVGSVGElement>) => {
    const interaction = interactionRef.current;
    if (!interaction || interaction.pointerId !== event.pointerId) return;
    if (overlayRef.current?.hasPointerCapture(event.pointerId)) overlayRef.current.releasePointerCapture(event.pointerId);
    interactionRef.current = null;
    if (interaction.kind !== 'create') return;
    const point = pointFromPointer(event) ?? previewPoint;
    if (!point) return;
    if (activeTool === 'brush') {
      finishCreatedDrawing(draftPointsRef.current);
      return;
    }
    const points = [...draftPointsRef.current];
    if (interaction.moved || interaction.existingCount > 0) points.push(point);
    if (points.length >= requiredPointCount(activeTool)) finishCreatedDrawing(points);
    else {
      draftPointsRef.current = points;
      setDraftPoints(points);
      setPreviewPoint(point);
    }
  };

  const renderLine = (start: ScreenPoint, end: ScreenPoint, color: string, lineWidth: number, dash?: string) => <>

    <line x1={start.x} y1={start.y} x2={end.x} y2={end.y} stroke="transparent" strokeWidth="14" className="drawing-hit-area" />
    <line x1={start.x} y1={start.y} x2={end.x} y2={end.y} stroke={color} strokeWidth={lineWidth} strokeDasharray={dash} />
  </>;

  const renderDrawing = (drawing: ChartDrawing): ReactNode => {
    const start = pointToCoordinates(drawing.start);
    const end = pointToCoordinates(drawing.end);
    if (!start || !end) return null;
    const color = drawingColor(drawing);
    const lineWidth = drawing.lineWidth ?? 2;
    const dash = drawingDash(drawing.lineStyle);
    if (drawing.type === 'horizontal') return <g>{renderLine({ x: 0, y: start.y }, { x: width, y: start.y }, color, lineWidth, dash)}<text x={horizontalLabelX} y={start.y - 6} fill={color} fontSize="11">{drawing.label ? `${drawing.label} · ` : ''}{formatPrice(drawing.start.price, pricePrecision)}</text></g>;
    if (drawing.type === 'vertical') return <g>{renderLine({ x: start.x, y: 0 }, { x: start.x, y: height }, color, lineWidth, dash)}<text x={start.x + 5} y="15" fill={color} fontSize="10">{drawing.label || new Date(drawing.start.time * 1000).toLocaleDateString('en-US', { timeZone: 'UTC' })}</text></g>;
    if (drawing.type === 'trend') return renderLine(start, end, color, lineWidth, dash);
    if (drawing.type === 'ray' || drawing.type === 'extended') {
      const segment = extendSegment(start, end, width, height, drawing.type);
      return renderLine(segment.start, segment.end, color, lineWidth, dash);
    }
    if (drawing.type === 'zone') {
      const x = Math.min(start.x, end.x);
      const y = Math.min(start.y, end.y);
      return <g><rect x={x} y={y} width={Math.max(2, Math.abs(end.x - start.x))} height={Math.max(2, Math.abs(end.y - start.y))} fill={color} fillOpacity=".14" stroke={color} strokeWidth={lineWidth} strokeDasharray={dash}/><text x={x + 5} y={y + 15} fill={color} fontSize="11">{drawing.label ?? 'ZONE'}</text></g>;
    }
    if (drawing.type === 'channel') {
      const offset = channelOffset(drawing);
      const shiftedStart = pointToCoordinates({ time: drawing.start.time, price: drawing.start.price + offset });
      const shiftedEnd = pointToCoordinates({ time: drawing.end.time, price: drawing.end.price + offset });
      if (!shiftedStart || !shiftedEnd) return null;
      return <g><polygon points={`${start.x},${start.y} ${end.x},${end.y} ${shiftedEnd.x},${shiftedEnd.y} ${shiftedStart.x},${shiftedStart.y}`} fill={color} fillOpacity=".09" stroke="none"/>{renderLine(start, end, color, lineWidth, dash)}{renderLine(shiftedStart, shiftedEnd, color, lineWidth, dash)}{drawing.label && <text x={start.x + 5} y={start.y - 7} fill={color} fontSize="11">{drawing.label}</text>}</g>;
    }
    if (drawing.type === 'fib') {
      const left = Math.min(start.x, end.x);
      const right = Math.max(start.x, end.x);
      return <g>{FIBONACCI_RETRACEMENTS.map(ratio => {
        const price = drawing.start.price + (drawing.end.price - drawing.start.price) * ratio;
        const y = seriesRef.current?.priceToCoordinate(price);
        if (y === null || y === undefined) return null;
        return <g key={ratio}>{renderLine({ x: left, y }, { x: right, y }, color, lineWidth, dash)}<text x={right + 5} y={y - 3} fill={color} fontSize="10">{(ratio * 100).toFixed(1)}% · {formatPrice(price, pricePrecision)}</text></g>;
      })}</g>;
    }
    if (drawing.type === 'fibExtension') {
      if (!drawing.third) return renderLine(start, end, color, lineWidth, dash);
      const third = pointToCoordinates(drawing.third);
      if (!third) return null;
      const left = Math.min(end.x, third.x);
      const right = Math.max(end.x, third.x) + 90;
      return <g>{renderLine(start, end, color, 1, '3 4')}{renderLine(end, third, color, 1, '3 4')}{FIBONACCI_EXTENSIONS.map(ratio => {
        const price = drawing.third!.price + (drawing.end.price - drawing.start.price) * ratio;
        const y = seriesRef.current?.priceToCoordinate(price);
        if (y === null || y === undefined) return null;
        return <g key={ratio}>{renderLine({ x: left, y }, { x: right, y }, color, lineWidth, dash)}<text x={right + 5} y={y - 3} fill={color} fontSize="10">{ratio.toFixed(3).replace(/0+$/, '').replace(/\.$/, '')} · {formatPrice(price, pricePrecision)}</text></g>;
      })}</g>;
    }
    if (isPositionDrawing(drawing)) {
      const isLong = drawing.type === 'long';
      const entry = drawing.start.price;
      const stop = drawing.end.price;
      const target = positionTarget(drawing);
      const targetY = seriesRef.current?.priceToCoordinate(target);
      if (targetY === null || targetY === undefined) return null;
      const x = Math.min(start.x, end.x);
      const boxWidth = Math.max(14, Math.abs(end.x - start.x));
      const risk = Math.abs(entry - stop);
      const reward = Math.abs(target - entry);
      const ratio = risk ? reward / risk : 0;
      const units = lots * contractSize;
      const currentPrice = candles[candles.length - 1]?.close;
      const estimatedPnl = currentPrice === undefined ? 0 : (currentPrice - entry) * (isLong ? 1 : -1) * units;
      const percent = (distance: number) => entry ? (distance / Math.abs(entry) * 100).toFixed(2) : '0.00';
      const stopText = `Stop ${formatPrice(stop, pricePrecision)}: ${formatPrice(risk, pricePrecision)} (${percent(risk)}%) · ${formatMoney(-risk * units)}`;
      const targetText = `Target ${formatPrice(target, pricePrecision)}: ${formatPrice(reward, pricePrecision)} (${percent(reward)}%) · ${formatMoney(reward * units)}`;
      const entryText = `Est. P&L: ${formatMoney(estimatedPnl)} · ${lots} lots`;
      const ratioText = `${drawing.label || (isLong ? 'LONG' : 'SHORT')} · Risk/reward: ${ratio.toFixed(2)}`;
      const label = (lines: string[], y: number, background: string, kind: string) => {
        const labelWidth = Math.max(...lines.map(line => line.length)) * 6.2 + 12;
        const labelHeight = lines.length * 13 + 5;
        const labelX = Math.max(2, Math.min(x + boxWidth / 2 - labelWidth / 2, width - labelWidth - 2));
        return <g data-position-label={kind} transform={`translate(${labelX}, ${y})`}>
          <rect width={labelWidth} height={labelHeight} rx="3" fill={background}/>
          {lines.map((line, index) => <text key={index} x="6" y={13 + index * 13} fill="#fff" fontSize="10" fontWeight="600" fontFamily="IBM Plex Mono, monospace">{line}</text>)}
        </g>;
      };
      const labelsVisible = x + boxWidth >= 0 && x <= width && (drawing.id === '__preview__' || (selectedId === drawing.id && activeTool === 'cursor'));
      return <g className="position-drawing">
        <title>Visual estimate based on the current order size and contract size. Excludes spread and slippage; this drawing does not place a trade.</title>
        <rect x={x} y={Math.min(start.y, targetY)} width={boxWidth} height={Math.max(2, Math.abs(targetY - start.y))} fill="#16a085" fillOpacity=".24" stroke="#16a085" strokeWidth={lineWidth}/>
        <rect x={x} y={Math.min(start.y, end.y)} width={boxWidth} height={Math.max(2, Math.abs(end.y - start.y))} fill="#e5535c" fillOpacity=".24" stroke="#e5535c" strokeWidth={lineWidth}/>
        {renderLine({ x, y: start.y }, { x: x + boxWidth, y: start.y }, '#e6e9e1', lineWidth, dash)}
        {labelsVisible && label([stopText], end.y + (isLong ? 3 : -18), '#dc4953', 'stop')}
        {labelsVisible && label([targetText], targetY + (isLong ? -18 : 3), '#098b73', 'target')}
        {labelsVisible && label([entryText, ratioText], start.y - 15, estimatedPnl < 0 ? '#dc4953' : '#098b73', 'entry')}
      </g>;
    }
    if (drawing.type === 'brush') {
      const points = (drawing.path ?? []).map(pointToCoordinates).filter((point): point is ScreenPoint => point !== null);
      if (points.length < 2) return null;
      const value = points.map(point => `${point.x},${point.y}`).join(' ');
      return <g><polyline points={value} fill="none" stroke="transparent" strokeWidth="14" className="drawing-hit-area"/><polyline points={value} fill="none" stroke={color} strokeWidth={lineWidth} strokeDasharray={dash} strokeLinecap="round" strokeLinejoin="round"/></g>;
    }
    if (drawing.type === 'measure') {
      const change = drawing.end.price - drawing.start.price;
      const percent = drawing.start.price ? change / drawing.start.price * 100 : 0;
      const bars = Math.abs(drawing.end.time - drawing.start.time) / timeframeSeconds(timeframe);
      return <g>{renderLine(start, end, color, lineWidth, dash ?? '4 3')}<rect x={end.x + 5} y={end.y - 31} width="132" height="38" rx="3" fill="#11130fee" stroke={color}/><text x={end.x + 11} y={end.y - 16} fill={color} fontSize="10">{change >= 0 ? '+' : ''}{formatPrice(change, pricePrecision)} · {percent >= 0 ? '+' : ''}{percent.toFixed(2)}%</text><text x={end.x + 11} y={end.y - 3} fill={color} fontSize="9">{bars.toFixed(1)} bars</text></g>;
    }
    return <g><circle cx={start.x} cy={start.y} r="4" fill={color}/><text x={start.x + 8} y={start.y - 8} fill={color} fontSize={drawing.type === 'text' ? 14 : 11} fontWeight={drawing.type === 'text' ? 500 : 600}>{drawing.label}</text></g>;
  };

  const previewPoints = activeTool === 'brush'
    ? draftPoints
    : [...draftPoints, ...(previewPoint && draftPoints.length < requiredPointCount(activeTool) ? [previewPoint] : [])];
  const preview = activeTool !== 'cursor' && activeTool !== 'crosshair' && previewPoints.length
    ? createDrawing(activeTool, previewPoints, timeframe, activeTool === 'text' ? 'Text' : activeLabel)
    : null;
  if (preview) preview.id = '__preview__';
  const visibleDrawings = [...scopedDrawings.filter(drawing => !drawing.hidden || showHidden), ...(preview ? [preview] : [])];

  const handleCoordinates = (drawing: ChartDrawing, handle: DrawingHandle): ScreenPoint | null => {
    if (isPositionDrawing(drawing) && (handle === 'target' || handle === 'end' || handle === 'width')) {
      const start = pointToCoordinates(drawing.start);
      const end = pointToCoordinates(drawing.end);
      if (!start || !end) return null;
      if (handle === 'width') return { x: end.x, y: start.y };
      if (handle === 'end') return { x: start.x, y: end.y };
      const y = seriesRef.current?.priceToCoordinate(positionTarget(drawing));
      return y !== null && y !== undefined ? { x: start.x, y } : null;
    }
    const point = handle === 'start' ? drawing.start : handle === 'end' ? drawing.end : drawing.third;
    return point ? pointToCoordinates(point) : null;
  };

  const annotationElements = visibleDrawings.map(drawing => {
    const isSelected = selectedId === drawing.id && activeTool === 'cursor';
    const hidden = drawing.hidden;
    return <g
      key={drawing.id}
      data-drawing-id={drawing.id}
      data-drawing-type={drawing.type}
      className={`${activeTool === 'cursor' && drawing.id !== '__preview__' ? 'drawing-selectable' : ''}${isSelected ? ' is-selected' : ''}${hidden ? ' is-hidden' : ''}`}
      opacity={drawing.id === '__preview__' ? 0.65 : hidden ? 0.28 : 1}
      role={drawing.id === '__preview__' ? undefined : 'button'}
      aria-label={drawingName(drawing)}
      onPointerDown={event => startMove(event, drawing)}
      onDoubleClick={event => { event.stopPropagation(); if (activeTool === 'cursor') openProperties(drawing); }}
      onContextMenu={event => openContextMenu(event, drawing)}
    >
      {renderDrawing(drawing)}
      {isSelected && drawingHandles(drawing).map(handle => {
        const coordinates = handleCoordinates(drawing, handle);
        return coordinates ? <circle key={handle} data-drawing-handle={handle} className={`drawing-handle drawing-handle--${handle}`} cx={coordinates.x} cy={coordinates.y} r="5" onPointerDown={event => startResize(event, drawing, handle)} /> : null;
      })}
    </g>;
  });

  const toolButton = (tool: DrawingTool, title: string, icon: ReactNode) => <button type="button" title={title} aria-label={title} aria-pressed={activeTool === tool} className={activeTool === tool ? 'is-active' : ''} onClick={() => selectTool(tool)}>{icon}</button>;
  const required = requiredPointCount(activeTool);
  const hint = drawingError || (activeTool === 'crosshair'
    ? 'Crosshair inspection · drawings cannot be moved'
    : activeTool === 'brush' ? 'Drag to draw freely · release to finish'
      : activeTool !== 'cursor'
        ? required === 1 ? 'Click chart to place · Esc to cancel'
          : `${draftPoints.length ? `Point ${Math.min(draftPoints.length + 1, required)} of ${required}` : 'Drag or click two points'}${activeTool === 'channel' || activeTool === 'fibExtension' ? ' · three points required' : ''} · Esc to cancel`
        : selectedDrawing ? selectedDrawing.locked ? 'Drawing locked · right-click to unlock or edit' : 'Drag to move · handles resize · double-click properties · right-click menu' : '');

  return <>
    <svg ref={overlayRef} className={`chart-annotation-layer${activeTool !== 'cursor' && activeTool !== 'crosshair' ? ' is-drawing' : ''}`} width={width} height={height} viewBox={`0 0 ${Math.max(1, width)} ${Math.max(1, height)}`} data-revision={revision} aria-label="Chart drawings" onPointerDown={handlePointerDown} onPointerMove={handlePointerMove} onPointerUp={handlePointerUp} onPointerCancel={handlePointerUp}>
      {annotationElements}
    </svg>
    <button type="button" className="chart-drawing-toolbar-toggle" title={toolbarHidden ? 'Show drawing toolbar' : 'Hide drawing toolbar'} aria-label={toolbarHidden ? 'Show drawing toolbar' : 'Hide drawing toolbar'} aria-expanded={!toolbarHidden} aria-controls={toolbarId} onClick={() => { if (!toolbarHidden) selectTool('cursor'); setToolbarHidden(value => !value); }}>{toolbarHidden ? <ChevronRight size={16}/> : <ChevronLeft size={16}/>}</button>
    {!toolbarHidden && <div id={toolbarId} ref={toolbarRef} className="chart-drawing-toolbar" role="toolbar" aria-label="Professional drawing tools">
      {toolButton('cursor', 'Cursor · select and edit', <MousePointer2 size={20}/>)}
      {toolButton('crosshair', 'Crosshair · inspect only', <Crosshair size={20}/>)}
      <span className="drawing-toolbar-divider"/>
      {toolButton('trend', 'Trend line · drag or click two points', <DrawingToolIcon tool="trend"/>)}
      {toolButton('horizontal', 'Horizontal line', <Minus size={20}/>)}
      {toolButton('vertical', 'Vertical line', <DrawingToolIcon tool="vertical"/>)}
      {toolButton('ray', 'Ray · extend forward', <DrawingToolIcon tool="ray"/>)}
      {toolButton('extended', 'Extended line · both directions', <DrawingToolIcon tool="extended"/>)}
      {toolButton('zone', 'Rectangle · two corners', <Square size={20}/>)}
      {toolButton('channel', 'Parallel channel · three points', <DrawingToolIcon tool="channel"/>)}
      {toolButton('fib', 'Fibonacci retracement · two points', <DrawingToolIcon tool="fib"/>)}
      {toolButton('fibExtension', 'Fibonacci extension · three points', <DrawingToolIcon tool="fibExtension"/>)}
      {toolButton('long', 'Long position · entry then stop', <DrawingToolIcon tool="long"/>)}
      {toolButton('short', 'Short position · entry then stop', <DrawingToolIcon tool="short"/>)}
      {toolButton('brush', 'Brush · drag to draw', <Brush size={20}/>)}
      {toolButton('text', 'Text · click to place', <Type size={20}/>)}
      {toolButton('measure', 'Measure · price, percentage and bars', <Ruler size={20}/>)}
      <button type="button" title="ICT labels and zones" aria-label="ICT labels and zones" aria-expanded={labelMenuOpen} className={labelMenuOpen || activeTool === 'label' ? 'is-active' : ''} onClick={() => { resetDraft(); setLabelMenuOpen(value => !value); }}><Tags size={16}/></button>
      <span className="drawing-toolbar-divider"/>
      <button type="button" title={magnet ? 'Magnet on · snap to candle OHLC' : 'Magnet off · free price placement'} aria-label="Toggle magnet snapping" aria-pressed={magnet} className={magnet ? 'is-active' : ''} onClick={() => setMagnet(value => !value)}><Magnet size={16}/></button>
      <button type="button" title="Undo · Ctrl+Z" aria-label="Undo drawing change" disabled={!pastRef.current.length} onClick={undo}><Undo2 size={16}/></button>
      <button type="button" title="Redo · Ctrl+Y" aria-label="Redo drawing change" disabled={!futureRef.current.length} onClick={redo}><Redo2 size={16}/></button>
      <button type="button" title={showHidden ? 'Conceal hidden drawings' : 'Reveal hidden drawings'} aria-label={showHidden ? 'Conceal hidden drawings' : 'Reveal hidden drawings'} aria-pressed={showHidden} className={showHidden ? 'is-active' : ''} onClick={() => setShowHidden(value => !value)}>{showHidden ? <Eye size={16}/> : <EyeOff size={16}/>}</button>
      <button type="button" title="Delete selected drawing · Delete" aria-label="Delete selected drawing" disabled={!selectedId} onClick={() => selectedId && deleteDrawing(selectedId)}><Trash2 size={16}/></button>
      <button type="button" title="Clear all drawings on every timeframe" aria-label="Clear all drawings" disabled={!drawings.length} onClick={() => { if (window.confirm('Remove all chart drawings on every timeframe?')) { commitDrawings([]); setSelectedId(null); setPropertyDraft(null); resetDraft(); } }}><Eraser size={16}/></button>
    </div>}
    {labelMenuOpen && <div className="ict-label-menu">
      <strong>ICT ZONES</strong>
      {['BULLISH FVG', 'BEARISH FVG', 'BULLISH ORDER BLOCK', 'BEARISH ORDER BLOCK'].map(label => <button type="button" key={label} onClick={() => { setActiveLabel(label); selectTool('zone'); }}>{label}</button>)}
      <strong>STRUCTURE LABELS</strong>
      {[...ICT_LABELS, 'PREMIUM', 'DISCOUNT'].map(label => <button type="button" key={label} onClick={() => { setActiveLabel(label); selectTool('label'); }}>{label}</button>)}
      <button type="button" onClick={() => { const text = window.prompt('Enter your chart label:'); if (text?.trim()) { setActiveLabel(text.trim().slice(0, 80)); selectTool('label'); } }}>CUSTOM TEXT...</button>
    </div>}
    {hint && <div className={`chart-drawing-hint${drawingError ? ' is-error' : ''}`} role="status">{hint}</div>}
    {contextMenu && (() => {
      const drawing = drawingsRef.current.find(item => item.id === contextMenu.id);
      if (!drawing) return null;
      return <div className="drawing-context-menu" role="menu" style={{ left: contextMenu.x, top: contextMenu.y }} onPointerDown={event => event.stopPropagation()}>
        <strong>{drawingName(drawing)}</strong>
        <button type="button" role="menuitem" onClick={() => openProperties(drawing)}><Settings2 size={13}/> Properties</button>
        <button type="button" role="menuitem" onClick={() => { updateDrawing(drawing.id, current => ({ ...current, hidden: !current.hidden })); if (!drawing.hidden) setSelectedId(null); setContextMenu(null); }}>{drawing.hidden ? <Eye size={13}/> : <EyeOff size={13}/>} {drawing.hidden ? 'Show drawing' : 'Hide drawing'}</button>
        <button type="button" role="menuitem" onClick={() => { updateDrawing(drawing.id, current => ({ ...current, locked: !current.locked })); setContextMenu(null); }}>{drawing.locked ? <Unlock size={13}/> : <Lock size={13}/>} {drawing.locked ? 'Unlock drawing' : 'Lock drawing'}</button>
        <button type="button" role="menuitem" className="is-danger" onClick={() => deleteDrawing(drawing.id)}><Trash2 size={13}/> Delete</button>
      </div>;
    })()}
    {propertyDraft && <div className="drawing-properties" role="dialog" aria-modal="false" aria-label={`${drawingName(propertyDraft)} properties`} onPointerDown={event => event.stopPropagation()}>
      <div className="drawing-properties-heading"><div><small>DRAWING PROPERTIES</small><strong>{drawingName(propertyDraft)}</strong></div><button type="button" aria-label="Close drawing properties" onClick={() => setPropertyDraft(null)}><X size={14}/></button></div>
      <div className="drawing-properties-body">
        <label><span>Label</span><input type="text" maxLength={80} value={propertyDraft.label ?? ''} placeholder="Optional label" onChange={event => setPropertyDraft(current => current ? { ...current, label: event.target.value } : current)}/></label>
        <div className="drawing-property-grid">
          <label><span>Color</span><input type="color" value={propertyDraft.color ?? DEFAULT_DRAWING_COLOR} onChange={event => setPropertyDraft(current => current ? { ...current, color: event.target.value } : current)}/></label>
          <label><span>Thickness</span><select value={propertyDraft.lineWidth ?? 2} onChange={event => setPropertyDraft(current => current ? { ...current, lineWidth: Number(event.target.value) as 1 | 2 | 3 | 4 } : current)}>{[1, 2, 3, 4].map(value => <option key={value} value={value}>{value}px</option>)}</select></label>
        </div>
        <label><span>Line style</span><select value={propertyDraft.lineStyle ?? 'solid'} onChange={event => setPropertyDraft(current => current ? { ...current, lineStyle: event.target.value as DrawingLineStyle } : current)}><option value="solid">Solid</option><option value="dashed">Dashed</option><option value="dotted">Dotted</option></select></label>
        <label><span>Timeframe</span><select value={propertyDraft.timeframeOnly && propertyDraft.timeframe ? propertyDraft.timeframe : 'ALL'} onChange={event => { const value = event.target.value; setPropertyDraft(current => current ? { ...current, timeframe: value === 'ALL' ? current.timeframe : value as Timeframe, timeframeOnly: value !== 'ALL' } : current); }}><option value="ALL">All timeframes</option>{TIMEFRAMES.map(value => <option key={value} value={value}>{value} only</option>)}</select></label>
        <div className="drawing-property-toggles"><label><input type="checkbox" checked={propertyDraft.hidden ?? false} onChange={event => setPropertyDraft(current => current ? { ...current, hidden: event.target.checked } : current)}/> Hidden</label><label><input type="checkbox" checked={propertyDraft.locked ?? false} onChange={event => setPropertyDraft(current => current ? { ...current, locked: event.target.checked } : current)}/> Locked</label></div>
      </div>
      <div className="drawing-properties-actions"><button type="button" onClick={() => setPropertyDraft(null)}>Cancel</button><button type="button" className="is-primary" onClick={() => { const saved = { ...propertyDraft, label: propertyDraft.label?.trim() }; updateDrawing(saved.id, () => saved); setPropertyDraft(null); if (saved.timeframeOnly && saved.timeframe && saved.timeframe !== timeframe) setSelectedId(null); }}><Check size={13}/> Save</button></div>
    </div>}
  </>;
}
