import type { Candle } from '../domain';

export type BottomEmaSellSettings = {
  pivLeft: number;
  pivRight: number;
  cooldown: number;
  bearOnly: boolean;
  trendLen: number;
  useTrend: boolean;
  useSlope: boolean;
  useWindow: boolean;
  win1: string;
  win2: string;
  timezone: string;
  rr: number;
  stopLen: number;
  stopBuf: number;
  boxBars: number;
  showLine: boolean;
  showDots: boolean;
};

export const DEFAULT_BOTTOM_EMA_SELL: BottomEmaSellSettings = {
  pivLeft: 2, pivRight: 2, cooldown: 5, bearOnly: true,
  trendLen: 110, useTrend: true, useSlope: true,
  useWindow: true, win1: '0300-0700', win2: '0800-1200', timezone: 'America/New_York',
  rr: 1.5, stopLen: 5, stopBuf: 1, boxBars: 15, showLine: true, showDots: true,
};

export type BottomEmaSignal = { time: number; index: number; entry: number; stop: number; target: number };
export type BottomEmaResult = {
  ema: { time: number; value: number }[];
  bottom: { time: number; value: number }[];
  dots: { time: number; value: number }[];
  signals: BottomEmaSignal[];
};

export function validSession(value: string): boolean {
  const match = /^(\d{2})(\d{2})-(\d{2})(\d{2})$/.exec(value);
  return !!match && Number(match[1]) < 24 && Number(match[2]) < 60 && Number(match[3]) < 24 && Number(match[4]) < 60;
}

export function validTimezone(value: string): boolean {
  try { new Intl.DateTimeFormat('en-US', { timeZone: value }); return true; } catch { return false; }
}

function inSession(minutes: number, session: string): boolean {
  const start = Number(session.slice(0, 2)) * 60 + Number(session.slice(2, 4));
  const end = Number(session.slice(5, 7)) * 60 + Number(session.slice(7, 9));
  return start === end || (start < end ? minutes >= start && minutes < end : minutes >= start || minutes < end);
}

export function calculateBottomEmaSell(candles: Candle[], settings: BottomEmaSellSettings): BottomEmaResult {
  const result: BottomEmaResult = { ema: [], bottom: [], dots: [], signals: [] };
  if (!validSession(settings.win1) || !validSession(settings.win2) || !validTimezone(settings.timezone)) return result;
  const clock = settings.useWindow ? new Intl.DateTimeFormat('en-US', { timeZone: settings.timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) : null;
  const alpha = 2 / (settings.trendLen + 1);
  let ema = 0;
  let level: number | undefined;
  let lastSignal = -99999;

  candles.forEach((candle, index) => {
    const previousEma = ema;
    const previousLevel = level;
    ema = index === 0 ? candle.close : alpha * candle.close + (1 - alpha) * ema;
    result.ema.push({ time: candle.time, value: ema });

    const pivotIndex = index - settings.pivRight;
    if (pivotIndex >= settings.pivLeft) {
      const pivot = candles[pivotIndex].close;
      let isPivot = true;
      for (let previous = pivotIndex - settings.pivLeft; previous < pivotIndex; previous += 1) {
        if (candles[previous].close < pivot) { isPivot = false; break; }
      }
      for (let next = pivotIndex + 1; isPivot && next <= index; next += 1) {
        if (candles[next].close <= pivot) isPivot = false;
      }
      if (isPivot) {
        level = pivot;
        if (settings.showDots) result.dots.push({ time: candles[pivotIndex].time, value: candle.close });
      }
    }
    if (settings.showLine && level !== undefined) result.bottom.push({ time: candle.time, value: level });

    const trendOk = (!settings.useTrend || candle.close < ema) && (!settings.useSlope || (index > 0 && ema < previousEma));
    const freshBreak = index > 0 && previousLevel !== undefined && candles[index - 1].close >= previousLevel;
    const candidate = level !== undefined && candle.close < level && freshBreak && (!settings.bearOnly || candle.close < candle.open) && trendOk && index - lastSignal >= settings.cooldown;
    let inWindow = true;
    if (candidate && clock) {
      const parts = clock.formatToParts(new Date(candle.time * 1000));
      const hour = Number(parts.find(part => part.type === 'hour')?.value);
      const minute = Number(parts.find(part => part.type === 'minute')?.value);
      inWindow = inSession(hour * 60 + minute, settings.win1) || inSession(hour * 60 + minute, settings.win2);
    }
    if (candidate && inWindow) {
      let highestClose = -Infinity;
      for (let previous = Math.max(0, index - settings.stopLen + 1); previous <= index; previous += 1) highestClose = Math.max(highestClose, candles[previous].close);
      const stop = highestClose + settings.stopBuf;
      result.signals.push({ time: candle.time, index, entry: candle.close, stop, target: candle.close - (stop - candle.close) * settings.rr });
      lastSignal = index;
    }
  });
  return result;
}
