import type { ChartDrawing, DrawingHandle, DrawingLineStyle, DrawingPoint, Timeframe } from '../domain';

export type DrawingTool = 'cursor' | 'crosshair' | ChartDrawing['type'];
export type ScreenPoint = { x: number; y: number };

export const DEFAULT_DRAWING_COLOR = '#d4aa59';
export const FIBONACCI_RETRACEMENTS = [0, 0.236, 0.382, 0.5, 0.618, 0.705, 0.786, 1];
export const FIBONACCI_EXTENSIONS = [0, 0.618, 1, 1.618, 2, 2.618];

export function createDrawingId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function requiredPointCount(tool: DrawingTool): number {
  if (tool === 'channel' || tool === 'fibExtension') return 3;
  if (tool === 'horizontal' || tool === 'vertical' || tool === 'label' || tool === 'text' || tool === 'brush') return 1;
  if (tool === 'cursor' || tool === 'crosshair') return 0;
  return 2;
}

export function isPositionDrawing(drawing: ChartDrawing): boolean {
  return drawing.type === 'long' || drawing.type === 'short';
}

export function positionTarget(drawing: ChartDrawing): number {
  if (drawing.target !== undefined) return drawing.target;
  const risk = Math.abs(drawing.start.price - drawing.end.price);
  return drawing.type === 'long' ? drawing.start.price + risk * 2 : drawing.start.price - risk * 2;
}

export function validPositionPrices(drawing: ChartDrawing): boolean {
  const entry = drawing.start.price;
  const stop = drawing.end.price;
  const target = positionTarget(drawing);
  return drawing.type === 'long' ? stop < entry && target > entry : stop > entry && target < entry;
}

export function createDrawing(tool: Exclude<DrawingTool, 'cursor' | 'crosshair'>, points: DrawingPoint[], timeframe: Timeframe, label?: string): ChartDrawing | null {
  const required = requiredPointCount(tool);
  if (!points.length || (tool !== 'brush' && points.length < required)) return null;
  if (tool === 'brush' && points.length < 2) return null;
  const start = points[0];
  const end = points[1] ?? start;
  const drawing: ChartDrawing = {
    id: createDrawingId(),
    type: tool,
    start,
    end,
    third: points[2],
    path: tool === 'brush' ? points : undefined,
    label: tool === 'text' ? label?.trim() || 'Text' : tool === 'label' || tool === 'zone' ? label : undefined,
    color: label?.includes('BEARISH') ? '#de5b56' : tool === 'zone' && label?.includes('BULLISH') ? '#39ff14' : DEFAULT_DRAWING_COLOR,
    lineWidth: 2,
    lineStyle: tool === 'horizontal' || tool === 'vertical' || tool === 'fib' || tool === 'fibExtension' ? 'dashed' : 'solid',
    timeframe,
  };
  if (isPositionDrawing(drawing)) {
    drawing.target = positionTarget(drawing);
    if (!validPositionPrices(drawing)) return null;
  }
  return drawing;
}

export function cloneDrawing(drawing: ChartDrawing): ChartDrawing {
  return {
    ...drawing,
    start: { ...drawing.start },
    end: { ...drawing.end },
    third: drawing.third ? { ...drawing.third } : undefined,
    path: drawing.path?.map(point => ({ ...point })),
  };
}

function translatePoint(point: DrawingPoint, timeDelta: number, priceDelta: number): DrawingPoint {
  return { time: point.time + timeDelta, price: point.price + priceDelta };
}

export function moveDrawing(drawing: ChartDrawing, timeDelta: number, priceDelta: number): ChartDrawing {
  if (drawing.locked) return drawing;
  return {
    ...drawing,
    start: translatePoint(drawing.start, timeDelta, priceDelta),
    end: translatePoint(drawing.end, timeDelta, priceDelta),
    third: drawing.third ? translatePoint(drawing.third, timeDelta, priceDelta) : undefined,
    path: drawing.path?.map(point => translatePoint(point, timeDelta, priceDelta)),
    target: drawing.target === undefined ? undefined : drawing.target + priceDelta,
  };
}

export function resizeDrawing(drawing: ChartDrawing, handle: DrawingHandle, point: DrawingPoint): ChartDrawing {
  if (drawing.locked) return drawing;
  if (handle === 'target') {
    if (!isPositionDrawing(drawing)) return drawing;
    const next = { ...drawing, target: point.price };
    return validPositionPrices(next) ? next : drawing;
  }
  if (isPositionDrawing(drawing) && handle === 'width') {
    return { ...drawing, end: { ...drawing.end, time: point.time } };
  }
  if (isPositionDrawing(drawing) && handle === 'end') {
    const next = { ...drawing, end: { ...drawing.end, price: point.price } };
    return validPositionPrices(next) ? next : drawing;
  }
  let next: ChartDrawing;
  if (drawing.type === 'horizontal') {
    next = { ...drawing, start: { ...drawing.start, price: point.price }, end: { ...drawing.end, price: point.price } };
  } else if (drawing.type === 'vertical') {
    next = { ...drawing, start: { ...drawing.start, time: point.time }, end: { ...drawing.end, time: point.time } };
  } else {
    next = { ...drawing, [handle]: point };
  }
  if (isPositionDrawing(next) && !validPositionPrices(next)) return drawing;
  return next;
}

export function drawingHandles(drawing: ChartDrawing): DrawingHandle[] {
  if (drawing.locked || drawing.type === 'brush') return [];
  if (drawing.type === 'horizontal' || drawing.type === 'vertical' || drawing.type === 'label' || drawing.type === 'text') return ['start'];
  if (drawing.type === 'channel' || drawing.type === 'fibExtension') return ['start', 'end', 'third'];
  if (isPositionDrawing(drawing)) return ['start', 'width', 'end', 'target'];
  return ['start', 'end'];
}

export function drawingColor(drawing: ChartDrawing): string {
  if (drawing.color) return drawing.color;
  if (drawing.label?.includes('BEARISH')) return '#de5b56';
  if (drawing.type === 'zone' || drawing.type === 'label') return '#39ff14';
  if (drawing.type === 'measure') return '#52a8ff';
  return DEFAULT_DRAWING_COLOR;
}

export function drawingDash(style: DrawingLineStyle | undefined): string | undefined {
  if (style === 'dashed') return '7 5';
  if (style === 'dotted') return '2 4';
  return undefined;
}

export function channelOffset(drawing: ChartDrawing): number {
  if (!drawing.third) return 0;
  const { start, end, third } = drawing;
  const timeSpan = end.time - start.time;
  const ratio = timeSpan === 0 ? 1 : (third.time - start.time) / timeSpan;
  const basePrice = start.price + (end.price - start.price) * ratio;
  return third.price - basePrice;
}

export function extendSegment(start: ScreenPoint, end: ScreenPoint, width: number, height: number, mode: 'ray' | 'extended'): { start: ScreenPoint; end: ScreenPoint } {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  if (Math.abs(dx) < 0.0001 && Math.abs(dy) < 0.0001) return { start, end };
  let minimum = mode === 'ray' ? 0 : Number.NEGATIVE_INFINITY;
  let maximum = 1;
  const boundaries: number[] = [];
  if (Math.abs(dx) > 0.0001) boundaries.push(-start.x / dx, (width - start.x) / dx);
  if (Math.abs(dy) > 0.0001) boundaries.push(-start.y / dy, (height - start.y) / dy);
  for (const value of boundaries) {
    if (!Number.isFinite(value)) continue;
    const x = start.x + dx * value;
    const y = start.y + dy * value;
    if (x < -0.01 || x > width + 0.01 || y < -0.01 || y > height + 0.01) continue;
    if (mode === 'extended' || value >= 0) {
      minimum = Math.min(minimum, value);
      maximum = Math.max(maximum, value);
    }
  }
  return {
    start: { x: start.x + dx * minimum, y: start.y + dy * minimum },
    end: { x: start.x + dx * maximum, y: start.y + dy * maximum },
  };
}

export function drawingName(drawing: ChartDrawing): string {
  const names: Record<ChartDrawing['type'], string> = {
    horizontal: 'Horizontal line', vertical: 'Vertical line', trend: 'Trend line', ray: 'Ray', extended: 'Extended line',
    zone: 'Rectangle', channel: 'Parallel channel', fib: 'Fibonacci retracement', fibExtension: 'Fibonacci extension',
    label: 'ICT label', text: 'Text', long: 'Long position', short: 'Short position', brush: 'Brush', measure: 'Measure',
  };
  return names[drawing.type];
}
