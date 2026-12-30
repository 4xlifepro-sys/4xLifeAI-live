import type { Candle } from '../domain';

export type SessionRangesSettings = {
  asianEnabled: boolean; asianStart: string; asianEnd: string; asianColor: string; asianExtend: string;
  londonEnabled: boolean; londonStart: string; londonEnd: string; londonColor: string;
  newYorkEnabled: boolean; newYorkStart: string; newYorkEnd: string; newYorkColor: string;
  lineWidth: number; lineStyle: 'solid' | 'dashed' | 'dotted'; labelSize: number; pipSize: number; adrDays: number;
  previousDay: boolean; previousWeek: boolean; currentWeek: boolean; levelLabels: boolean; dayTimeLabels: boolean;
  sessionTimeLines: boolean; sessionTimeColor: string;
  asianTimeColor: string; londonTimeColor: string; newYorkTimeColor: string;
};

export const DEFAULT_SESSION_RANGES: SessionRangesSettings = {
  asianEnabled: true, asianStart: '20:00', asianEnd: '02:00', asianColor: '#438dff', asianExtend: '11:30',
  londonEnabled: true, londonStart: '03:00', londonEnd: '07:00', londonColor: '#22b8a5',
  newYorkEnabled: true, newYorkStart: '08:00', newYorkEnd: '12:00', newYorkColor: '#b8c1cc',
  lineWidth: 1, lineStyle: 'solid', labelSize: 11, pipSize: 0.1, adrDays: 21,
  previousDay: true, previousWeek: true, currentWeek: false, levelLabels: true, dayTimeLabels: false,
  sessionTimeLines: true, sessionTimeColor: '#ef5260',
  asianTimeColor: '#438dff', londonTimeColor: '#39ff14', newYorkTimeColor: '#ffffff',
};

export function restoreSessionRanges(value: unknown): SessionRangesSettings {
  const result = { ...DEFAULT_SESSION_RANGES };
  if (!value || typeof value !== 'object') return result;
  const saved = value as Record<string, unknown>;
  for (const key of Object.keys(result) as (keyof SessionRangesSettings)[]) {
    const candidate = saved[key];
    if (typeof result[key] === 'boolean' && typeof candidate === 'boolean') Object.assign(result, { [key]: candidate });
    else if (key.endsWith('Color') && typeof candidate === 'string' && /^#[0-9a-f]{6}$/i.test(candidate)) Object.assign(result, { [key]: candidate });
    else if ((key.endsWith('Start') || key.endsWith('End') || key === 'asianExtend') && typeof candidate === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(candidate)) Object.assign(result, { [key]: candidate });
  }
  if (saved.lineStyle === 'solid' || saved.lineStyle === 'dashed' || saved.lineStyle === 'dotted') result.lineStyle = saved.lineStyle;
  for (const [key, min, max] of [['lineWidth', 1, 4], ['labelSize', 8, 20], ['pipSize', 0.000001, 1000], ['adrDays', 1, 365]] as const) {
    const number = saved[key];
    if (typeof number === 'number' && Number.isFinite(number) && number >= min && number <= max) result[key] = key === 'pipSize' ? number : Math.round(number);
  }
  return result;
}

type LocalParts = { day: string; minutes: number; seconds: number };
const formatter = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
const hourOffsets = new Map<number, number | null>();
function formattedLocalParts(time: number): LocalParts {
  const parts = Object.fromEntries(formatter.formatToParts(new Date(time * 1000)).map(part => [part.type, part.value]));
  return { day: `${parts.year}-${parts.month}-${parts.day}`, minutes: Number(parts.hour) * 60 + Number(parts.minute), seconds: Number(parts.second) };
}
function shiftDay(day: string, amount: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}
function localEpoch(day: string, minutes: number): number {
  return Date.parse(`${day}T00:00:00Z`) / 1000 + minutes * 60;
}
function localParts(time: number): LocalParts {
  const hour = Math.floor(time / 3600);
  let offset = hourOffsets.get(hour);
  if (offset === undefined) {
    const start = hour * 3600;
    const first = formattedLocalParts(start);
    const last = formattedLocalParts(start + 3599);
    const firstOffset = localEpoch(first.day, first.minutes) + first.seconds - start;
    const lastOffset = localEpoch(last.day, last.minutes) + last.seconds - (start + 3599);
    offset = firstOffset === lastOffset ? firstOffset : null;
    if (hourOffsets.size >= 50000) hourOffsets.clear();
    hourOffsets.set(hour, offset);
  }
  if (offset === null) return formattedLocalParts(time);
  const date = new Date((time + offset) * 1000);
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return { day: `${year}-${month}-${day}`, minutes: date.getUTCHours() * 60 + date.getUTCMinutes(), seconds: date.getUTCSeconds() };
}
function nyTime(day: string, minutes: number): number {
  const target = localEpoch(day, minutes);
  const offsets = new Set([-36, -12, 0, 12, 36].map(hours => {
    const sample = target + hours * 3600;
    const local = localParts(sample);
    return localEpoch(local.day, local.minutes) + local.seconds - sample;
  }));
  const candidates = [...offsets].map(offset => {
    const time = target - offset;
    const local = localParts(time);
    return { time, difference: localEpoch(local.day, local.minutes) + local.seconds - target };
  });
  const exact = candidates.filter(candidate => candidate.difference === 0).sort((first, second) => first.time - second.time)[0];
  if (exact) return exact.time;
  return candidates.filter(candidate => candidate.difference > 0).sort((first, second) => first.difference - second.difference)[0]?.time ?? candidates[0].time;
}
function minutes(value: string): number { return Number(value.slice(0, 2)) * 60 + Number(value.slice(3)); }
function weekStart(day: string): string {
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  return shiftDay(day, -((weekday + 6) % 7));
}

type Range = { high: number; low: number; highTime: number; lowTime: number };
export type SessionRange = Range & { key: string; code: 'A' | 'L' | 'N'; tradingDay: string; start: number; end: number; extend: number; color: string; complete: boolean; adr: number | null };
export type SessionLevel = { label: string; value: number; color: string; start: number; end: number; timeLabel?: string };
export type SessionRangesResult = { sessions: SessionRange[]; levels: SessionLevel[] };
function updateRange(range: Range, candle: Candle) {
  if (candle.high > range.high) { range.high = candle.high; range.highTime = candle.time; }
  if (candle.low < range.low) { range.low = candle.low; range.lowTime = candle.time; }
}
function newRange(candle: Candle): Range { return { high: candle.high, low: candle.low, highTime: candle.time, lowTime: candle.time }; }

type SessionAccumulator = ReturnType<typeof newSessionAccumulator> & { settings: SessionRangesSettings };

function newSessionAccumulator(settings: SessionRangesSettings) {
  const sessions = new Map<string, SessionRange>();
  const days = new Map<string, Range>();
  const weeks = new Map<string, Range>();
  const configurations = [
    { code: 'A' as const, enabled: settings.asianEnabled, start: minutes(settings.asianStart), end: minutes(settings.asianEnd), color: settings.asianColor },
    { code: 'L' as const, enabled: settings.londonEnabled, start: minutes(settings.londonStart), end: minutes(settings.londonEnd), color: settings.londonColor },
    { code: 'N' as const, enabled: settings.newYorkEnabled, start: minutes(settings.newYorkStart), end: minutes(settings.newYorkEnd), color: settings.newYorkColor },
  ];
  return { sessions, days, weeks, configurations };
}

function processSessionCandle(state: SessionAccumulator, candle: Candle) {
    const { sessions, days, weeks, configurations, settings } = state;
    const local = localParts(candle.time);
    const week = weekStart(local.day);
    const dayRange = days.get(local.day);
    if (dayRange) { const updated = { ...dayRange }; updateRange(updated, candle); days.set(local.day, updated); } else days.set(local.day, newRange(candle));
    const weekRange = weeks.get(week);
    if (weekRange) { const updated = { ...weekRange }; updateRange(updated, candle); weeks.set(week, updated); } else weeks.set(week, newRange(candle));
    for (const config of configurations) {
      if (!config.enabled || config.start === config.end) continue;
      const crosses = config.start > config.end;
      const inSession = crosses ? local.minutes >= config.start || local.minutes < config.end : local.minutes >= config.start && local.minutes < config.end;
      if (!inSession) continue;
      const tradingDay = crosses && local.minutes >= config.start ? shiftDay(local.day, 1) : local.day;
      const key = `${config.code}:${tradingDay}`;
      const existing = sessions.get(key);
      if (existing) { if (candle.time >= existing.start && candle.time < existing.end) { const updated = { ...existing }; updateRange(updated, candle); sessions.set(key, updated); } continue; }
      const startDay = crosses ? shiftDay(tradingDay, -1) : tradingDay;
      const start = nyTime(startDay, config.start);
      const end = nyTime(tradingDay, config.end);
      if (candle.time < start || candle.time >= end) continue;
      let extend = config.code === 'A' ? nyTime(tradingDay, minutes(settings.asianExtend)) : end;
      if (extend < end) extend = end;
      sessions.set(key, { ...newRange(candle), key, code: config.code, tradingDay, start, end, extend, color: config.color, complete: false, adr: null });
    }
}

function finishSessionRanges(state: SessionAccumulator, now: number): SessionRangesResult {
  const { sessions, days, weeks, settings } = state;
  const dayKeys = [...days.keys()].sort();
  const completedSessions = [...sessions.values()].map(existing => {
    const session = { ...existing, complete: now >= existing.end };
    if (session.code === 'A' && session.complete) {
      let left = 0;
      let right = dayKeys.length;
      while (left < right) { const middle = Math.floor((left + right) / 2); if (dayKeys[middle] < session.tradingDay) left = middle + 1; else right = middle; }
      const previous = dayKeys.slice(Math.max(0, left - settings.adrDays), left);
      if (previous.length === settings.adrDays) session.adr = previous.reduce((sum, day) => { const range = days.get(day)!; return sum + range.high - range.low; }, 0) / previous.length;
    }
    return session;
  });
  const currentDay = localParts(now).day;
  const currentWeek = weekStart(currentDay);
  const previousDay = dayKeys.filter(day => day < currentDay).at(-1);
  const previousWeek = [...weeks.keys()].sort().filter(week => week < currentWeek).at(-1);
  const levels: SessionLevel[] = [];
  const addLevels = (range: Range | undefined, highLabel: string, lowLabel: string, color: string, start: number) => {
    if (!range) return;
    levels.push({ label: highLabel, value: range.high, color, start, end: now }, { label: lowLabel, value: range.low, color, start, end: now });
  };
  if (settings.previousDay && previousDay) addLevels(days.get(previousDay), 'YH', 'YL', '#f4d24b', nyTime(currentDay, 0));
  if (settings.previousWeek && previousWeek) addLevels(weeks.get(previousWeek), 'PWH', 'PWL', '#f49d38', nyTime(currentWeek, 0));
  if (settings.currentWeek) addLevels(weeks.get(currentWeek), 'WH', 'WL', '#a4a952', nyTime(currentWeek, 0));
  if (settings.dayTimeLabels) {
    const range = days.get(currentDay);
    if (range) {
      const label = (time: number) => { const local = localParts(time); return `${String(Math.floor(local.minutes / 60)).padStart(2, '0')}:${String(local.minutes % 60).padStart(2, '0')}`; };
      levels.push({ label: 'HOD', value: range.high, color: '#b6c0b3', start: range.highTime, end: range.highTime, timeLabel: label(range.highTime) }, { label: 'LOD', value: range.low, color: '#b6c0b3', start: range.lowTime, end: range.lowTime, timeLabel: label(range.lowTime) });
    }
  }
  return { sessions: completedSessions, levels };
}

export function calculateSessionRanges(candles: Candle[], settings: SessionRangesSettings): SessionRangesResult {
  if (!candles.length) return { sessions: [], levels: [] };
  const state = { ...newSessionAccumulator(settings), settings };
  for (const candle of candles) processSessionCandle(state, candle);
  return finishSessionRanges(state, candles[candles.length - 1].time);
}

export function createSessionRangesCalculator() {
  let state: SessionAccumulator | null = null;
  let processed = 0;
  let first: Candle | undefined;
  let checkpoint: Candle | undefined;
  let settingsKey = '';
  return (candles: Candle[], settings: SessionRangesSettings): SessionRangesResult => {
    if (!candles.length) { state = null; processed = 0; first = undefined; checkpoint = undefined; return { sessions: [], levels: [] }; }
    const nextSettingsKey = JSON.stringify(settings);
    if (!state || settingsKey !== nextSettingsKey || candles[0] !== first || processed > candles.length - 1 || (processed > 0 && candles[processed - 1] !== checkpoint)) {
      state = { ...newSessionAccumulator(settings), settings };
      processed = 0;
      first = candles[0];
      settingsKey = nextSettingsKey;
    }
    while (processed < candles.length - 1) {
      processSessionCandle(state, candles[processed]);
      checkpoint = candles[processed];
      processed += 1;
    }
    const preview = { ...state, sessions: new Map(state.sessions), days: new Map(state.days), weeks: new Map(state.weeks) };
    const last = candles[candles.length - 1];
    processSessionCandle(preview, last);
    return finishSessionRanges(preview, last.time);
  };
}
