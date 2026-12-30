import type { RefObject } from 'react';
import type { IChartApi, ISeriesApi, Logical } from 'lightweight-charts';
import { timeframeSeconds, type Candle, type Timeframe } from '../domain';
import { DEFAULT_SESSION_RANGES, type SessionRangesResult, type SessionRangesSettings } from '../lib/sessionRanges';

const sessionTimeFormatter = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

export function SessionRangesOverlay({ chartRef, seriesRef, candles, timeframe, now, width, height, settings, result, linesOnly = false }: { chartRef: RefObject<IChartApi | null>; seriesRef: RefObject<ISeriesApi<'Candlestick'> | null>; candles: Candle[]; timeframe: Timeframe; now: number; width: number; height: number; settings: SessionRangesSettings; result: SessionRangesResult; linesOnly?: boolean }) {
  const chart = chartRef.current;
  const series = seriesRef.current;
  if (!chart || !series || !candles.length || !width || !height) return null;
  const coordinate = (time: number): number | null => {
    let left = 0;
    let right = candles.length;
    while (left < right) { const middle = Math.floor((left + right) / 2); if (candles[middle].time < time) left = middle + 1; else right = middle; }
    let logical: number;
    if (left === 0) logical = (time - candles[0].time) / timeframeSeconds(timeframe);
    else if (left === candles.length) logical = candles.length - 1 + (time - candles[candles.length - 1].time) / timeframeSeconds(timeframe);
    else logical = left - 1 + (time - candles[left - 1].time) / (candles[left].time - candles[left - 1].time);
    const floor = Math.floor(logical);
    const first = chart.timeScale().logicalToCoordinate(floor as Logical);
    const second = chart.timeScale().logicalToCoordinate((floor + 1) as Logical);
    return first === null || second === null ? null : first + (second - first) * (logical - floor);
  };
  const dash = settings.lineStyle === 'dashed' ? '6 4' : settings.lineStyle === 'dotted' ? '2 4' : undefined;
  return <svg className="session-ranges-overlay" width={width} height={height} aria-label="Session ranges and price levels">
    {!linesOnly && result.sessions.map(session => {
      const start = coordinate(session.start);
      const end = coordinate(Math.min(session.end, now));
      const extension = coordinate(Math.min(session.extend, now));
      const high = series.priceToCoordinate(session.high);
      const low = series.priceToCoordinate(session.low);
      const mid = series.priceToCoordinate((session.high + session.low) / 2);
      if (start === null || end === null || extension === null || high === null || low === null || mid === null || Math.max(end, extension) < 0 || start > width) return null;
      const label = `${session.code} = ${Math.round((session.high - session.low) / settings.pipSize)}${session.code === 'A' ? `  ADR = ${session.adr === null ? '—' : Math.round(session.adr / settings.pipSize)}` : ''}`;
      return <g key={session.key}>
        <rect x={start} y={Math.min(high, low)} width={Math.max(1, end - start)} height={Math.abs(low - high)} fill={session.color} fillOpacity="0.1" />
        {[high, low].map((y, index) => <line key={index} x1={start} x2={end} y1={y} y2={y} stroke={session.color} strokeWidth={settings.lineWidth} strokeDasharray={dash} />)}
        <line x1={start} x2={end} y1={mid} y2={mid} stroke={session.color} strokeWidth={settings.lineWidth} strokeDasharray="2 4" />
        {[start, end].map((x, index) => <line key={index} x1={x} x2={x} y1={high} y2={low} stroke={session.color} strokeWidth={settings.lineWidth} strokeDasharray={dash} />)}
        {session.code === 'A' && session.complete && extension > end && [high, low, mid].map((y, index) => <line key={index} x1={end} x2={extension} y1={y} y2={y} stroke={session.color} strokeWidth={settings.lineWidth} strokeDasharray={index === 2 ? '2 4' : dash} />)}
        {session.complete && <text x={(start + end) / 2} y={Math.max(high, low) + settings.labelSize + 3} fill={session.color} fontSize={settings.labelSize} textAnchor="middle">{label}</text>}
      </g>;
    })}
    {!linesOnly && result.levels.map(level => {
      const start = coordinate(level.start);
      const end = coordinate(level.end);
      const price = series.priceToCoordinate(level.value);
      if (start === null || end === null || price === null || end < 0 || start > width) return null;
      return <g key={`${level.label}:${level.start}`}>
        {!level.timeLabel && <line x1={Math.max(0, start)} x2={Math.min(width, end)} y1={price} y2={price} stroke={level.color} strokeWidth={settings.lineWidth} strokeDasharray="6 4" />}
        {(settings.levelLabels || level.timeLabel) && <text x={level.timeLabel ? start + 4 : Math.min(width - 3, end)} y={price - 4} fill={level.color} fontSize={settings.labelSize} textAnchor={level.timeLabel ? 'start' : 'end'}>{level.timeLabel ? `${level.label} ${level.timeLabel} NY` : level.label}</text>}
      </g>;
    })}
    {settings.sessionTimeLines && [...new Map(result.sessions.flatMap(session => (session.complete ? [session.start, session.end] : [session.start]).map(time => [linesOnly ? `${session.code}:${time}` : String(time), { time, code: session.code }] as const))).values()].filter(marker => marker.time <= now).map(({ time, code }) => {
      const x = coordinate(time);
      if (x === null || x < 0 || x > width) return null;
      const color = linesOnly ? ({ A: settings.asianTimeColor ?? DEFAULT_SESSION_RANGES.asianTimeColor, L: settings.londonTimeColor ?? DEFAULT_SESSION_RANGES.londonTimeColor, N: settings.newYorkTimeColor ?? DEFAULT_SESSION_RANGES.newYorkTimeColor })[code] : settings.sessionTimeColor;
      const red = parseInt(color.slice(1, 3), 16);
      const green = parseInt(color.slice(3, 5), 16);
      const blue = parseInt(color.slice(5, 7), 16);
      const textColor = (red * 299 + green * 587 + blue * 114) / 1000 > 150 ? '#10120f' : '#fff';
      const label = `${sessionTimeFormatter.format(new Date(time * 1000))} NY`;
      const labelWidth = 112;
      const labelX = Math.max(0, Math.min(width - labelWidth, x - labelWidth / 2));
      return <g key={`session-time:${linesOnly ? code : ''}:${time}`} className="session-time-marker" data-time={time} data-session={code}>
        <line x1={x} x2={x} y1={0} y2={height} stroke={color} strokeWidth={1} strokeOpacity={0.8} />
        <rect x={labelX} y={Math.max(0, height - 18)} width={labelWidth} height={18} fill={color} />
        <text x={labelX + labelWidth / 2} y={Math.max(0, height - 5)} fill={textColor} fontSize={10} fontFamily="IBM Plex Mono, monospace" textAnchor="middle">{label}</text>
      </g>;
    })}
  </svg>;
}
