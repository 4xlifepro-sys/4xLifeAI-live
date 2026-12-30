import { useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import { DEFAULT_BOTTOM_EMA_SELL, validSession, validTimezone, type BottomEmaSellSettings } from '../lib/bottomEmaSell';

type Props = {
  settings: BottomEmaSellSettings;
  onSave: (settings: BottomEmaSellSettings) => void;
  onClose: () => void;
};

type NumberKey = 'pivLeft' | 'pivRight' | 'cooldown' | 'trendLen' | 'rr' | 'stopLen' | 'stopBuf' | 'boxBars';
type BooleanKey = 'bearOnly' | 'useTrend' | 'useSlope' | 'useWindow' | 'showLine' | 'showDots';

export function BottomEmaSettings({ settings, onSave, onClose }: Props) {
  const [draft, setDraft] = useState(settings);
  const [error, setError] = useState('');
  const numberField = (key: NumberKey, label: string, min: number, step = 1) => (
    <label>{label}<input type="number" min={min} step={step} value={Number.isFinite(draft[key]) ? draft[key] : ''} onChange={event => setDraft(current => ({ ...current, [key]: event.target.value === '' ? NaN : Number(event.target.value) }))} /></label>
  );
  const toggle = (key: BooleanKey, label: string) => (
    <label className="bottom-ema-toggle"><input type="checkbox" checked={draft[key]} onChange={event => setDraft(current => ({ ...current, [key]: event.target.checked }))} />{label}</label>
  );
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const integerFields: NumberKey[] = ['pivLeft', 'pivRight', 'cooldown', 'trendLen', 'stopLen', 'boxBars'];
    if (integerFields.some(key => !Number.isInteger(draft[key])) || draft.pivLeft < 1 || draft.pivRight < 1 || draft.cooldown < 0 || draft.trendLen < 1 || draft.stopLen < 1 || draft.boxBars < 5 || !Number.isFinite(draft.rr) || draft.rr < 0.1 || !Number.isFinite(draft.stopBuf) || draft.stopBuf < 0) {
      setError('Check the numeric values and minimums.');
      return;
    }
    if (!validSession(draft.win1) || !validSession(draft.win2) || !validTimezone(draft.timezone)) {
      setError('Use HHMM-HHMM for windows and a valid timezone, e.g. America/New_York.');
      return;
    }
    onSave(draft);
    onClose();
  };
  return (
    <form className="bottom-ema-settings" onSubmit={submit} aria-label="Bottom EMA Sell settings">
      <div className="drawing-properties-heading"><div><small>INDICATOR SETTINGS</small><strong>Bottom EMA Sell</strong></div><button type="button" aria-label="Close indicator settings" onClick={onClose}><X size={15} /></button></div>
      <div className="bottom-ema-settings-body">
        <strong>ENTRY</strong>
        <div className="bottom-ema-grid">{numberField('pivLeft', 'Bottom: bars left', 1)}{numberField('pivRight', 'Bottom: bars right', 1)}{numberField('cooldown', 'Min bars between signals', 0)}</div>
        {toggle('bearOnly', 'Signal bar must be a down candle')}
        <strong>TREND FILTER</strong>
        <div className="bottom-ema-grid">{numberField('trendLen', 'Trend EMA length', 1)}</div>
        {toggle('useTrend', 'Price must be below trend EMA')}{toggle('useSlope', 'Trend EMA must be sloping down')}
        <strong>TRADE WINDOWS</strong>
        {toggle('useWindow', 'Use trade time windows')}
        <div className="bottom-ema-grid"><label>Trade window 1<input type="text" value={draft.win1} onChange={event => setDraft(current => ({ ...current, win1: event.target.value }))} /></label><label>Trade window 2<input type="text" value={draft.win2} onChange={event => setDraft(current => ({ ...current, win2: event.target.value }))} /></label></div>
        <label>Session timezone<input type="text" value={draft.timezone} onChange={event => setDraft(current => ({ ...current, timezone: event.target.value }))} /></label>
        <strong>RISK</strong>
        <div className="bottom-ema-grid">{numberField('rr', 'Target (R multiple)', 0.1, 0.1)}{numberField('stopLen', 'Stop: highest close lookback', 1)}{numberField('stopBuf', 'Stop buffer', 0, 0.1)}{numberField('boxBars', 'Box length (bars)', 5)}</div>
        <strong>STYLE</strong>
        {toggle('showLine', 'Show bottom level line')}{toggle('showDots', 'Show bottom dots')}
        <p>Signals are visual only and do not place trades. TradingView alerts are not available here.</p>
        {error && <p role="alert" className="bottom-ema-error">{error}</p>}
      </div>
      <div className="drawing-properties-actions"><button type="button" onClick={() => setDraft({ ...DEFAULT_BOTTOM_EMA_SELL })}>Reset</button><button type="submit" className="is-primary">Apply</button></div>
    </form>
  );
}
