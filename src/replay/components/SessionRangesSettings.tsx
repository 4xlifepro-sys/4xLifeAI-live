import { useEffect, useState } from 'react';
import type { SessionRangesSettings as Settings } from '../lib/sessionRanges';

function NumberSetting({ label, value, min, max, integer, onChange }: { label: string; value: number; min: number; max: number; integer: boolean; onChange: (next: number) => void }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => { setDraft(String(value)); }, [value]);
  return <label>{label}<input type="text" inputMode={integer ? 'numeric' : 'decimal'} aria-label={label} value={draft} onChange={event => { const text = event.target.value; setDraft(text); const next = Number(text); if (text.trim() !== '' && Number.isFinite(next) && next >= min && next <= max && (!integer || Number.isInteger(next))) onChange(next); }} onBlur={() => { const next = Number(draft); if (draft.trim() === '' || !Number.isFinite(next) || next < min || next > max || (integer && !Number.isInteger(next))) setDraft(String(value)); }} /></label>;
}

export function SessionRangesSettings({ value, onChange }: { value: Settings; onChange: (value: Settings) => void }) {
  const set = <Key extends keyof Settings>(key: Key, next: Settings[Key]) => onChange({ ...value, [key]: next });
  const sessions = [
    { title: 'Asian', enabled: 'asianEnabled', start: 'asianStart', end: 'asianEnd', color: 'asianColor' },
    { title: 'London', enabled: 'londonEnabled', start: 'londonStart', end: 'londonEnd', color: 'londonColor' },
    { title: 'New York', enabled: 'newYorkEnabled', start: 'newYorkStart', end: 'newYorkEnd', color: 'newYorkColor' },
  ] as const;
  const number = (key: 'lineWidth' | 'labelSize' | 'pipSize' | 'adrDays', label: string, min: number, max: number) => <NumberSetting key={key} label={label} value={value[key]} min={min} max={max} integer={key !== 'pipSize'} onChange={next => set(key, next)} />;
  const checkbox = (key: 'previousDay' | 'previousWeek' | 'currentWeek' | 'levelLabels' | 'dayTimeLabels' | 'sessionTimeLines', label: string) => <label className="session-settings-check"><input type="checkbox" checked={value[key]} onChange={event => set(key, event.target.checked)} />{label}</label>;
  return <div className="indicator-live-settings session-settings">
    <p>Session times use New York time, including daylight saving. Candles are assigned by their opening time.</p>
    {sessions.map(session => <div className="session-settings-group" key={session.title}>
      <label className="session-settings-check"><input type="checkbox" checked={value[session.enabled]} onChange={event => set(session.enabled, event.target.checked)} />{session.title}</label>
      <label>Start<input type="time" aria-label={`${session.title} start`} value={value[session.start]} onChange={event => { if (event.target.value) set(session.start, event.target.value); }} /></label>
      <label>End<input type="time" aria-label={`${session.title} end`} value={value[session.end]} onChange={event => { if (event.target.value) set(session.end, event.target.value); }} /></label>
      <label>Color<input type="color" aria-label={`${session.title} color`} value={value[session.color]} onChange={event => set(session.color, event.target.value)} /></label>
    </div>)}
    <label>Asian extend until<input type="time" aria-label="Asian extend until" value={value.asianExtend} onChange={event => { if (event.target.value) set('asianExtend', event.target.value); }} /></label>
    <label>Line style<select aria-label="Session line style" value={value.lineStyle} onChange={event => set('lineStyle', event.target.value as Settings['lineStyle'])}><option value="solid">Solid</option><option value="dashed">Dashed</option><option value="dotted">Dotted</option></select></label>
    {number('lineWidth', 'Line width', 1, 4)}{number('labelSize', 'Label size', 8, 20)}{number('pipSize', 'Pip size', 0.000001, 1000)}{number('adrDays', 'ADR days', 1, 365)}
    {checkbox('sessionTimeLines', 'Show session time lines')}
    <label>Time line color<input type="color" aria-label="Session time line color" value={value.sessionTimeColor} onChange={event => set('sessionTimeColor', event.target.value)} /></label>
    {checkbox('previousDay', 'Previous day high / low')}{checkbox('previousWeek', 'Previous week high / low')}{checkbox('currentWeek', 'This week high / low')}{checkbox('levelLabels', 'Show level labels')}{checkbox('dayTimeLabels', 'Show daily high / low times')}
    <p>Session ranges are available on M1–H1. ADR needs the selected number of previous days in the imported data.</p>
  </div>;
}
