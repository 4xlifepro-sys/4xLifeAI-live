import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { IChartApi, ISeriesApi } from 'lightweight-charts';
import { formatPrice, type Trade } from '../domain';

type ChartRef = { current: IChartApi | null };
type SeriesRef = { current: ISeriesApi<'Candlestick'> | null };

export type TradeLevelsUpdate = { stopLoss?: number; takeProfit?: number };

type TradeLinesLayerProps = {
  chartRef: ChartRef;
  seriesRef: SeriesRef;
  trades: Trade[];
  width: number;
  height: number;
  pricePrecision: number;
  interactive: boolean;
  onTradeLevelsChange: (tradeId: string, updates: TradeLevelsUpdate) => void;
};

type DragState = {
  tradeId: string;
  field: 'stopLoss' | 'takeProfit' | 'entry';
  pointerId: number;
  originY: number;
  entry: number;
  side: 'buy' | 'sell';
  hasStopLoss: boolean;
  hasTakeProfit: boolean;
};

export function TradeLinesLayer({ seriesRef, trades, width, height, pricePrecision, interactive, onTradeLevelsChange }: TradeLinesLayerProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const [dragKey, setDragKey] = useState<string | null>(null);

  const startDrag = (event: ReactPointerEvent<SVGGElement>, trade: Trade, field: 'stopLoss' | 'takeProfit' | 'entry') => {
    if (event.button !== 0 || trade.status === 'closed' || !interactive || trade.side === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    svgRef.current?.setPointerCapture(event.pointerId);
    dragRef.current = { tradeId: trade.id, field, pointerId: event.pointerId, originY: event.clientY, entry: trade.orderPrice ?? trade.entryPrice, side: trade.side, hasStopLoss: trade.stopLoss !== undefined, hasTakeProfit: trade.takeProfit !== undefined };
    setDragKey(`${trade.id}:${field}`);
  };

  const moveDrag = (event: ReactPointerEvent<SVGSVGElement>) => {
    const drag = dragRef.current;
    const series = seriesRef.current;
    const svg = svgRef.current;
    if (!drag || drag.pointerId !== event.pointerId || !series || !svg) return;
    const bounds = svg.getBoundingClientRect();
    const price = series.coordinateToPrice(event.clientY - bounds.top);
    if (price === null || !Number.isFinite(price)) return;
    const rounded = Number(price.toFixed(pricePrecision));
    if (drag.field === 'entry') {
      if (Math.abs(event.clientY - drag.originY) < 3) return;
      const updates: TradeLevelsUpdate = {};
      if (drag.side === 'buy') {
        if (rounded < drag.entry && !drag.hasStopLoss) updates.stopLoss = rounded;
        if (rounded > drag.entry && !drag.hasTakeProfit) updates.takeProfit = rounded;
      } else {
        if (rounded > drag.entry && !drag.hasStopLoss) updates.stopLoss = rounded;
        if (rounded < drag.entry && !drag.hasTakeProfit) updates.takeProfit = rounded;
      }
      if (updates.stopLoss !== undefined || updates.takeProfit !== undefined) onTradeLevelsChange(drag.tradeId, updates);
      return;
    }
    const valid = drag.field === 'stopLoss'
      ? drag.side === 'buy' ? rounded < drag.entry : rounded > drag.entry
      : drag.side === 'buy' ? rounded > drag.entry : rounded < drag.entry;
    if (valid) onTradeLevelsChange(drag.tradeId, { [drag.field]: rounded });
  };

  const endDrag = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (dragRef.current?.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setDragKey(null);
    if (svgRef.current?.hasPointerCapture(event.pointerId)) svgRef.current.releasePointerCapture(event.pointerId);
  };

  const lineEntries = trades.flatMap(trade => {
    if (trade.status === 'closed') return [];
    const rows: { key: string; trade: Trade; field: 'stopLoss' | 'takeProfit' | 'entry'; price: number }[] = [
      { key: `${trade.id}:entry`, trade, field: 'entry', price: trade.status === 'pending' ? trade.orderPrice ?? trade.entryPrice : trade.entryPrice },
    ];
    if (trade.stopLoss !== undefined) rows.push({ key: `${trade.id}:stopLoss`, trade, field: 'stopLoss', price: trade.stopLoss });
    if (trade.takeProfit !== undefined) rows.push({ key: `${trade.id}:takeProfit`, trade, field: 'takeProfit', price: trade.takeProfit });
    return rows;
  });

  return (
    <svg
      ref={svgRef}
      className={`trade-lines-layer${interactive ? ' is-interactive' : ''}`}
      width={width}
      height={height}
      viewBox={`0 0 ${Math.max(1, width)} ${Math.max(1, height)}`}
      aria-label="Trade stop loss and take profit lines"
      onPointerMove={moveDrag}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
    >
      {lineEntries.map(({ key, trade, field, price }) => {
        const y = seriesRef.current?.priceToCoordinate(price);
        if (y === null || y === undefined || !Number.isFinite(y) || y < -6 || y > height + 6) return null;
        const isStop = field === 'stopLoss';
        const color = field === 'entry' ? trade.side === 'buy' ? '#39ff14' : '#de5b56' : isStop ? '#de5b56' : '#39ff14';
        const dragging = dragKey === key;
        const label = `${field === 'entry' ? `${trade.side.toUpperCase()} ${trade.orderKind === 'market' ? 'ENTRY' : trade.orderKind.toUpperCase()} · ${trade.remainingLots.toFixed(2)} LOT` : isStop ? 'SL' : 'TP'} ${formatPrice(price, pricePrecision)}`;
        const labelWidth = label.length * 6.6 + 14;
        return (
          <g
            key={key}
            className={`trade-line${dragging ? ' is-dragging' : ''}`}
            data-trade-id={trade.id}
            data-trade-field={field}
            onPointerDown={event => startDrag(event, trade, field)}
          >
            <title>{field === 'entry' ? 'Drag to add stop loss or take profit' : `Drag up or down to move ${isStop ? 'stop loss' : 'take profit'}`}</title>
            <line className="trade-line-hit" x1={0} y1={y} x2={width} y2={y} stroke="transparent" strokeWidth={14} />
            {dragging && <>
              <line x1={0} y1={y} x2={width} y2={y} stroke={color} strokeWidth={2} strokeDasharray="5 4" />
              <g transform={`translate(${Math.max(2, width - labelWidth - 8)}, ${y})`}>
                <rect width={labelWidth} height={17} y={-8.5} rx={3} fill={color} />
                <text x={labelWidth / 2} y={3.5} textAnchor="middle" fill="#0e100c" fontSize={10} fontWeight={700} fontFamily="IBM Plex Mono, monospace">{label}</text>
              </g>
            </>}
          </g>
        );
      })}
    </svg>
  );
}
