import { useEffect, useRef, useState } from 'react';
import { Check, Eye, EyeOff, Plus, Search, Settings2, Trash2, X } from 'lucide-react';
import { createIndicator, INDICATOR_LIBRARY, indicatorName, type IndicatorCategory, type IndicatorId, type IndicatorInstance, type IndicatorParams } from '../lib/indicators';
import type { BottomEmaSellSettings } from '../lib/bottomEmaSell';
import { DEFAULT_SESSION_RANGES, type SessionRangesSettings as SessionSettings } from '../lib/sessionRanges';
import { SessionRangesSettings } from './SessionRangesSettings';

const CATEGORIES: ('All' | IndicatorCategory)[] = ['All', 'Trend', 'Momentum', 'Volatility', 'Volume', 'Custom'];

type Props = {
  menuRef: { current: HTMLDivElement | null };
  active: IndicatorInstance[];
  onChange: (indicators: IndicatorInstance[]) => void;
  onCustomSettings: (indicator: IndicatorInstance) => void;
  onClose: () => void;
  initialEditingId?: string | null;
};

export function IndicatorsPanel({ menuRef, active, onChange, onCustomSettings, onClose, initialEditingId = null }: Props) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<'All' | IndicatorCategory>('All');
  const [editingId, setEditingId] = useState<string | null>(initialEditingId);
  const searchRef = useRef<HTMLInputElement>(null);
  const initialEditingRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (initialEditingId && initialEditingRef.current) {
      initialEditingRef.current.scrollIntoView({ block: 'nearest' });
      initialEditingRef.current.querySelector<HTMLElement>('.indicator-live-settings input, .indicator-live-settings select')?.focus();
    } else searchRef.current?.focus();
  }, []);
  const update = (instanceId: string, updateIndicator: (indicator: IndicatorInstance) => IndicatorInstance) => onChange(active.map(indicator => indicator.instanceId === instanceId ? updateIndicator(indicator) : indicator));
  const updateParams = (indicator: IndicatorInstance, params: IndicatorParams) => update(indicator.instanceId, current => ({ ...current, params }));
  const add = (id: IndicatorId) => onChange([...active, createIndicator(id)]);
  const remove = (instanceId: string) => { if (editingId === instanceId) setEditingId(null); onChange(active.filter(indicator => indicator.instanceId !== instanceId)); };
  const matches = (id: IndicatorId, name: string, description = '') => {
    const definition = INDICATOR_LIBRARY.find(item => item.id === id)!;
    return (category === 'All' || definition.category === category) && `${name} ${description}`.toLowerCase().includes(query.trim().toLowerCase());
  };
  const library = INDICATOR_LIBRARY.filter(item => matches(item.id, item.name, `${item.shortName} ${item.description}`));
  const visibleActive = active.filter(indicator => matches(indicator.id, indicatorName(indicator)));

  const settings = (indicator: IndicatorInstance) => {
    if (editingId !== indicator.instanceId) return null;
    if (indicator.id === 'bottomEmaSell') return null;
    if (indicator.id === 'sessionRanges') return <SessionRangesSettings value={indicator.params as SessionSettings} onChange={params => update(indicator.instanceId, current => ({ ...current, params, color: params.asianColor }))} />;
    if (indicator.id === 'sessionTimeLines') {
      const params = indicator.params as SessionSettings;
      const updateSession = (changes: Partial<SessionSettings>) => updateParams(indicator, { ...params, ...changes });
      return <div className="indicator-live-settings session-settings"><p>Session times are in New York time.</p>{([
        ['Asian', 'asianEnabled', 'asianStart', 'asianEnd', 'asianTimeColor'],
        ['London', 'londonEnabled', 'londonStart', 'londonEnd', 'londonTimeColor'],
        ['New York', 'newYorkEnabled', 'newYorkStart', 'newYorkEnd', 'newYorkTimeColor'],
      ] as const).map(([name, enabled, start, end, color]) => <div className="session-settings-group" key={name}><label className="session-settings-check"><input type="checkbox" checked={params[enabled]} onChange={event => updateSession({ [enabled]: event.target.checked })} /> {name}</label><label>Start<input aria-label={`${name} start`} type="time" value={params[start]} onChange={event => { if (event.target.value) updateSession({ [start]: event.target.value }); }} /></label><label>End<input aria-label={`${name} end`} type="time" value={params[end]} onChange={event => { if (event.target.value) updateSession({ [end]: event.target.value }); }} /></label><label>Line color<input aria-label={`${name} line color`} type="color" value={params[color] ?? DEFAULT_SESSION_RANGES[color]} onChange={event => updateSession({ [color]: event.target.value })} /></label></div>)}</div>;
    }
    if (indicator.id === 'vwap') {
      const params = indicator.params as { anchor: 'session' | 'week' | 'month' };
      return <div className="indicator-live-settings"><label>Anchor<select aria-label={`${indicatorName(indicator)} anchor`} value={params.anchor} onChange={event => updateParams(indicator, { anchor: event.target.value as 'session' | 'week' | 'month' })}><option value="session">Session</option><option value="week">Week</option><option value="month">Month</option></select></label></div>;
    }
    const params = indicator.params as { length: number; stdDev?: number };
    return <div className="indicator-live-settings"><label>Length<input aria-label={`${indicatorName(indicator)} length`} type="number" min="2" max="500" step="1" value={params.length} onChange={event => { const length = Number(event.target.value); if (Number.isFinite(length) && length >= 2 && length <= 500) updateParams(indicator, indicator.id === 'bollinger' ? { length, stdDev: params.stdDev ?? 2 } : { length }); }} /></label>{indicator.id === 'bollinger' && <label>Std dev<input aria-label={`${indicatorName(indicator)} standard deviation`} type="number" min="0.1" max="10" step="0.1" value={params.stdDev} onChange={event => { const stdDev = Number(event.target.value); if (Number.isFinite(stdDev) && stdDev >= 0.1 && stdDev <= 10) updateParams(indicator, { length: params.length, stdDev }); }} /></label>}</div>;
  };

  return <div ref={menuRef} id="indicators-menu" className="indicators-panel" role="dialog" aria-label="Indicators">
    <div className="indicators-panel-heading"><div><strong>Indicators</strong><small>{active.length} on the selected chart</small></div><button type="button" aria-label="Close indicators" title="Close indicators" onClick={onClose}><X size={16} /></button></div>
    <label className="indicator-search"><Search size={15} /><input ref={searchRef} type="search" placeholder="Search indicators" aria-label="Search indicators" value={query} onChange={event => setQuery(event.target.value)} />{query && <button type="button" aria-label="Clear indicator search" onClick={() => setQuery('')}><X size={13} /></button>}</label>
    <div className="indicator-categories" role="tablist" aria-label="Indicator categories">{CATEGORIES.map(item => <button key={item} type="button" role="tab" aria-selected={category === item} className={category === item ? 'is-selected' : ''} onClick={() => setCategory(item)}>{item}</button>)}</div>
    <div className="indicators-panel-body">
      <section className="indicator-section" aria-labelledby="on-chart-heading"><h3 id="on-chart-heading">On chart <span>{active.length}</span></h3>
        {visibleActive.length ? visibleActive.map(indicator => <div className="active-indicator" key={indicator.instanceId} ref={indicator.instanceId === initialEditingId ? initialEditingRef : undefined}>
          <div className="active-indicator-row">
            <label className="indicator-color" title={indicator.id === 'sessionTimeLines' ? 'Set all session line colors' : `${indicatorName(indicator)} color`}><input type="color" aria-label={indicator.id === 'sessionTimeLines' ? 'Set all session line colors' : `${indicatorName(indicator)} color`} value={indicator.color} onChange={event => { const color = event.target.value; update(indicator.instanceId, current => current.id === 'sessionRanges' ? { ...current, color, params: { ...(current.params as SessionSettings), asianColor: color } } : current.id === 'sessionTimeLines' ? { ...current, color, params: { ...(current.params as SessionSettings), asianTimeColor: color, londonTimeColor: color, newYorkTimeColor: color } } : { ...current, color }); }} /><span style={{ background: indicator.id === 'sessionTimeLines' ? `linear-gradient(90deg, ${(indicator.params as SessionSettings).asianTimeColor ?? DEFAULT_SESSION_RANGES.asianTimeColor} 0 33%, ${(indicator.params as SessionSettings).londonTimeColor ?? DEFAULT_SESSION_RANGES.londonTimeColor} 33% 66%, ${(indicator.params as SessionSettings).newYorkTimeColor ?? DEFAULT_SESSION_RANGES.newYorkTimeColor} 66%)` : indicator.color }} /></label>
            <span className="active-indicator-name">{indicatorName(indicator)}{!indicator.visible && <small>Hidden</small>}</span>
            <div className="active-indicator-actions">
              <button type="button" title={indicator.visible ? 'Hide indicator' : 'Show indicator'} aria-label={`${indicator.visible ? 'Hide' : 'Show'} ${indicatorName(indicator)}`} aria-pressed={!indicator.visible} onClick={() => update(indicator.instanceId, current => ({ ...current, visible: !current.visible }))}>{indicator.visible ? <Eye size={14} /> : <EyeOff size={14} />}</button>
              <button type="button" title="Indicator settings" aria-label={`${indicatorName(indicator)} settings`} aria-expanded={indicator.id === 'bottomEmaSell' ? undefined : editingId === indicator.instanceId} onClick={() => indicator.id === 'bottomEmaSell' ? onCustomSettings(indicator) : setEditingId(current => current === indicator.instanceId ? null : indicator.instanceId)}><Settings2 size={14} /></button>
              <button type="button" className="is-danger" title="Remove indicator" aria-label={`Remove ${indicatorName(indicator)}`} onClick={() => remove(indicator.instanceId)}><Trash2 size={14} /></button>
            </div>
          </div>
          {settings(indicator)}
        </div>) : <p className="indicator-empty">{active.length ? 'No active indicators match this filter.' : 'Add an indicator from the library.'}</p>}
      </section>
      <section className="indicator-section indicator-library" aria-labelledby="library-heading"><h3 id="library-heading">Library</h3>
        {library.length ? library.map(item => <div className="library-indicator" key={item.id}><div><strong>{item.name}</strong><small>{item.description}</small></div><button type="button" aria-label={`Add ${item.name}`} title={`Add ${item.name}`} onClick={() => add(item.id)}><Plus size={14} /><span>Add</span></button></div>) : <p className="indicator-empty">No indicators found.</p>}
      </section>
    </div>
    <footer className="indicators-panel-footer"><span><Check size={12} /> Applies to the selected chart</span><button type="button" disabled={!active.length} onClick={() => { setEditingId(null); onChange([]); }}>Remove all</button></footer>
  </div>;
}

export function bottomParams(indicator: IndicatorInstance): BottomEmaSellSettings {
  return indicator.params as BottomEmaSellSettings;
}
