import { useEffect, useState } from 'react';
import { CandlestickChart, ChartNoAxesCombined, Crosshair, Eye, Palette, X } from 'lucide-react';
import { CHART_TIMEZONES, DEFAULT_CHART_APPEARANCE, type ChartAppearance } from '../lib/chartAppearance';

type Section = 'Symbol' | 'Status line' | 'Scales and lines' | 'Canvas' | 'Trading';
const sections: { name: Section; icon: typeof Eye }[] = [
  { name: 'Symbol', icon: CandlestickChart },
  { name: 'Status line', icon: Eye },
  { name: 'Scales and lines', icon: ChartNoAxesCombined },
  { name: 'Canvas', icon: Palette },
  { name: 'Trading', icon: Crosshair },
];

export function ChartSettings({ symbol, appearance, onApply, onClose }: { symbol: string; appearance: ChartAppearance; onApply: (value: ChartAppearance) => void; onClose: () => void }) {
  const [draft, setDraft] = useState<ChartAppearance>(() => ({ ...appearance }));
  const [section, setSection] = useState<Section>('Symbol');
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  const set = <Key extends keyof ChartAppearance>(key: Key, value: ChartAppearance[Key]) => setDraft(current => ({ ...current, [key]: value }));
  const toggle = (key: 'colorByPreviousClose' | 'showBody' | 'showBorders' | 'showWicks' | 'showOhlc' | 'showIndicatorLegend' | 'autoScale' | 'showTime' | 'showGrid' | 'showCrosshair' | 'showTradeLines', label: string) => <label className="chart-settings-check"><input type="checkbox" checked={draft[key]} onChange={event => set(key, event.target.checked)} /> <span>{label}</span></label>;
  const color = (key: 'bodyUp' | 'bodyDown' | 'borderUp' | 'borderDown' | 'wickUp' | 'wickDown' | 'background' | 'gridColor', label: string) => <input type="color" aria-label={label} title={label} value={draft[key]} onChange={event => set(key, event.target.value)} />;
  return <div className="chart-settings-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="chart-settings-dialog" role="dialog" aria-modal="true" aria-labelledby="chart-settings-title">
      <header className="chart-settings-header"><div><h2 id="chart-settings-title">Chart settings</h2><small>{symbol} · selected chart</small></div><button type="button" aria-label="Close chart settings" onClick={onClose}><X size={17} /></button></header>
      <div className="chart-settings-layout">
        <nav className="chart-settings-nav" aria-label="Chart settings sections">{sections.map(({ name, icon: Icon }) => <button type="button" key={name} className={section === name ? 'is-selected' : ''} aria-pressed={section === name} onClick={() => setSection(name)}><Icon size={15} /><span>{name}</span></button>)}</nav>
        <div className="chart-settings-content">
          {section === 'Symbol' && <>
            <h3>Candles</h3>
            {toggle('colorByPreviousClose', 'Color bars based on previous close')}
            <div className="chart-settings-color-row">{toggle('showBody', 'Body')}<div>{color('bodyUp', 'Up candle body color')}{color('bodyDown', 'Down candle body color')}</div></div>
            <div className="chart-settings-color-row">{toggle('showBorders', 'Borders')}<div>{color('borderUp', 'Up candle border color')}{color('borderDown', 'Down candle border color')}</div></div>
            <div className="chart-settings-color-row">{toggle('showWicks', 'Wick')}<div>{color('wickUp', 'Up candle wick color')}{color('wickDown', 'Down candle wick color')}</div></div>
            <h3>Display</h3>
            <label className="chart-settings-select">Precision <select aria-label="Chart precision" value={draft.precision} onChange={event => set('precision', event.target.value === 'default' ? 'default' : Number(event.target.value) as ChartAppearance['precision'])}><option value="default">Default (CSV)</option>{[0, 1, 2, 3, 4, 5, 6].map(value => <option key={value} value={value}>{value} decimal places</option>)}</select></label>
            <label className="chart-settings-select">Timezone <select aria-label="Chart timezone" value={draft.timezone} onChange={event => set('timezone', event.target.value as ChartAppearance['timezone'])}>{CHART_TIMEZONES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
            <p className="chart-settings-note">Display settings only. Historical prices and replay times are unchanged.</p>
          </>}
          {section === 'Status line' && <><h3>Status line</h3>{toggle('showOhlc', 'Show open, high, low and close')}{toggle('showIndicatorLegend', 'Show indicator names and values')}</>}
          {section === 'Scales and lines' && <><h3>Price scale</h3><label className="chart-settings-select">Scale mode <select aria-label="Price scale mode" value={draft.scaleMode} onChange={event => set('scaleMode', event.target.value as ChartAppearance['scaleMode'])}><option value="normal">Normal</option><option value="logarithmic">Logarithmic</option><option value="percentage">Percentage</option></select></label>{toggle('autoScale', 'Auto scale')}{toggle('showTime', 'Show time on axis')}</>}
          {section === 'Canvas' && <><h3>Appearance</h3><div className="chart-settings-color-row"><span>Background</span><div>{color('background', 'Chart background color')}</div></div><div className="chart-settings-color-row">{toggle('showGrid', 'Grid lines')}<div>{color('gridColor', 'Grid line color')}</div></div>{toggle('showCrosshair', 'Show crosshair')}</>}
          {section === 'Trading' && <><h3>Trading</h3>{toggle('showTradeLines', 'Show trade, stop loss and take profit lines')}<p className="chart-settings-note">Hiding lines does not change orders, positions or trade results.</p></>}
        </div>
      </div>
      <footer className="chart-settings-footer"><button type="button" className="chart-settings-reset" onClick={() => setDraft({ ...DEFAULT_CHART_APPEARANCE })}>Reset</button><div><button type="button" onClick={onClose}>Cancel</button><button type="button" className="is-primary" onClick={() => onApply(draft)}>OK</button></div></footer>
    </div>
  </div>;
}
