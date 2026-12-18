import { AlertTriangle, Check, Copy, Zap } from 'lucide-react';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { formatSignalPrice, getDecisionBadgeLabel, getExpiryLabel, getOrderLabel, getTimeframeAlignment, hasPublishableLevels } from '../lib/chartAnalyzerDisplay';

function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

type TradeTarget = {
  price: number;
  label: 'TP1' | 'TP2' | 'TP3';
  risk_reward: number;
  distance: number;
  distance_unit: string;
};

export interface AnalyzerResult {
  strategy_version: string;
  symbol: string | null;
  bias_1h: 'bullish' | 'bearish' | 'range' | 'unclear';
  structure_15m: string;
  decision: 'BUY' | 'SELL' | 'NO_TRADE';
  order_type: 'market' | 'buy_limit' | 'sell_limit' | null;
  entry: number | null;
  stop_loss: number | null;
  stop_distance: number | null;
  distance_unit: string | null;
  take_profits: TradeTarget[];
  expiry_candles: number | null;
  invalidation: string | null;
  rationale: string[];
  confidence: 'low' | 'medium' | 'high' | null;
  confidence_score?: number | null;
  warnings: string[];
  screenshot_time: string | null;
  generated_at: string;
  management_style: 'A' | 'B' | 'C' | 'D';
  current_price: number | null;
  support_resistance: { support: number | null; resistance: number | null; support_source: string | null; resistance_source: string | null };
  what_would_make_this_a_trade: string;
  reason: string;
  log_id: string | null;
}

interface ChartAnalyzerResultCardProps {
  result: AnalyzerResult;
  contextOnly: boolean;
  isAdmin: boolean;
  publishAvailable: boolean;
  copyStatus: 'idle' | 'copied' | 'failed';
  accountBalance: string;
  riskPercent: string;
  riskBudget: number;
  estimatedLots: number | null;
  positionSizeSupported: boolean;
  onCopySignal: () => void;
  onAccountBalanceChange: (value: string) => void;
  onRiskPercentChange: (value: string) => void;
}

function managementText(style: AnalyzerResult['management_style']): string {
  if (style === 'A') return 'At TP1: close 50%, move the remaining stop to entry. Take the rest at TP2; never widen the stop.';
  if (style === 'B') return 'Keep the original stop in place; do not move it to breakeven. Never widen the stop.';
  if (style === 'C') return 'Use TP1, TP2 and TP3; position split is unspecified. Never widen the stop.';
  return 'Use TP1 as the single target. Never widen the stop.';
}

export default function ChartAnalyzerResultCard({
  result,
  contextOnly,
  isAdmin,
  publishAvailable,
  copyStatus,
  accountBalance,
  riskPercent,
  riskBudget,
  estimatedLots,
  positionSizeSupported,
  onCopySignal,
  onAccountBalanceChange,
  onRiskPercentChange,
}: ChartAnalyzerResultCardProps) {
  const aligned = getTimeframeAlignment(result.bias_1h, result.structure_15m);
  const decisionColor = result.decision === 'BUY'
    ? 'text-emerald-300 border-emerald-400/40 bg-emerald-500/10'
    : result.decision === 'SELL'
      ? 'text-rose-300 border-rose-400/40 bg-rose-500/10'
      : 'text-amber-200 border-amber-300/40 bg-amber-400/10';
  const prices = [
    { label: 'ENTRY', value: result.entry, color: 'text-white', background: 'bg-slate-700/50', detail: result.order_type === 'market' ? getOrderLabel(result.order_type) : null },
    { label: 'STOP LOSS', value: result.stop_loss, color: 'text-rose-400', background: 'bg-rose-500/10', detail: result.stop_distance !== null && result.distance_unit ? `${result.stop_distance.toFixed(1)} ${result.distance_unit}` : null },
    ...result.take_profits.map(target => ({
      label: target.label,
      value: target.price,
      color: 'text-emerald-400',
      background: 'bg-emerald-500/10',
      detail: `${target.label} · ${target.risk_reward.toFixed(2)}R${Number.isFinite(target.distance) && target.distance_unit ? ` · ${target.distance.toFixed(1)} ${target.distance_unit}` : ''}`,
    })),
  ].filter(level => level.value !== null);
  const rationale = [...new Set(result.rationale)].slice(0, 4);
  const canPublish = hasPublishableLevels(result);
  const confidenceScore = typeof result.confidence_score === 'number' && Number.isFinite(result.confidence_score)
    ? Math.max(0, Math.min(80, result.confidence_score))
    : null;

  return (
    <div className="space-y-5">
      <section className="overflow-hidden rounded-2xl border border-cyan-400/20 bg-gradient-to-br from-slate-800/70 via-slate-900/90 to-blue-950/70 shadow-2xl backdrop-blur-sm">
        <header className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-700/60 px-4 py-4 sm:px-6 sm:py-5">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <h2 className="text-xl font-black tracking-tight text-white sm:text-2xl">{result.symbol || 'Instrument unclear'}</h2>
              <span className="rounded-md border border-cyan-300/30 bg-cyan-400/10 px-2 py-1 text-[10px] font-extrabold tracking-[0.15em] text-cyan-200">BETA</span>
              {contextOnly && <span className="rounded-md border border-amber-300/30 bg-amber-300/10 px-2 py-1 text-[10px] font-bold uppercase tracking-wide text-amber-200">Context only</span>}
            </div>
            <p className="mt-1 text-xs font-medium text-slate-400 sm:text-sm">1H bias + 15M entry</p>
            <p className="mt-2 text-xs text-slate-500">{new Date(result.generated_at).toLocaleString()}</p>
          </div>
          {result.confidence && <span className="rounded-full border border-slate-600 bg-slate-950/50 px-3 py-1.5 text-xs font-bold uppercase tracking-wide text-slate-300">{result.confidence} confidence</span>}
        </header>

        {aligned !== 'UNKNOWN' && <div className={cn('border-b px-4 py-3 text-sm font-bold sm:px-6', aligned === 'ALIGNED' ? 'border-emerald-400/20 bg-emerald-500/10 text-emerald-200' : 'border-amber-300/20 bg-amber-400/10 text-amber-200')}>
          {aligned === 'ALIGNED' ? 'Timeframes aligned, stronger signal' : 'Timeframes disagree'}
        </div>}

        <div className="p-4 sm:p-6">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-lg font-bold text-white">Trade Levels</h3>
              <p className="mt-1 text-xs font-medium text-slate-400">{result.decision === 'NO_TRADE' ? 'Wait for a clean setup' : `Use these prices to ${result.decision}`}</p>
            </div>
            <span className={cn('rounded-xl border px-4 py-2 text-base font-black tracking-wide', decisionColor)}>
              {getDecisionBadgeLabel(result.decision, result.order_type)}
            </span>
          </div>

          {result.decision !== 'NO_TRADE' && <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            {prices.map(level => <div key={level.label} className={cn('min-w-0 rounded-xl border border-slate-600/50 p-3 text-center', level.background)}>
              <p className="text-[10px] font-bold uppercase tracking-[0.13em] text-slate-400">{level.label}</p>
              <p className={cn('mt-1 break-all font-mono text-base font-bold sm:text-lg', level.color)}>{formatSignalPrice(result.symbol, level.value)}</p>
              {level.detail && <p className="mt-1 text-[11px] text-slate-400">{level.detail}</p>}
            </div>)}
          </div>}

          {result.decision === 'NO_TRADE' && <div className="mt-4 rounded-xl border border-amber-300/20 bg-amber-300/[0.04] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2"><h4 className="text-sm font-bold text-white">Watch plan</h4><span className="text-[10px] font-bold uppercase tracking-[0.13em] text-amber-200">Ideas only · not signals</span></div>
            <ul className="mt-3 space-y-2 text-sm leading-relaxed text-slate-300">
              {result.support_resistance.support !== null && <li><span className="font-semibold text-emerald-200">If price holds support:</span> wait for visible confirmation near {formatSignalPrice(result.symbol, result.support_resistance.support)}.</li>}
              {result.support_resistance.resistance !== null && <li><span className="font-semibold text-rose-200">If price rejects resistance:</span> wait for visible confirmation near {formatSignalPrice(result.symbol, result.support_resistance.resistance)}.</li>}
              {result.support_resistance.support === null && result.support_resistance.resistance === null && <li>No visible support or resistance is available for a watch idea.</li>}
            </ul>
          </div>}

          {result.decision === 'NO_TRADE' && confidenceScore !== null && <div className="mt-4 rounded-xl border border-slate-700 bg-slate-950/50 p-4">
            <div className="flex justify-between text-xs font-semibold text-slate-300"><span>Confidence</span><span>{confidenceScore}/80</span></div>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-800"><div className="h-full rounded-full bg-cyan-300" style={{ width: `${confidenceScore / 80 * 100}%` }} /></div>
          </div>}

          {result.decision !== 'NO_TRADE' && <div className="mt-4 space-y-3">
            <p className="rounded-xl border border-slate-700/60 bg-slate-950/45 p-3 text-sm text-slate-200">{managementText(result.management_style)}</p>
            {getExpiryLabel(result.expiry_candles) && <p className="rounded-xl border border-amber-300/20 bg-amber-300/[0.04] p-3 text-sm text-amber-100">Expires after {getExpiryLabel(result.expiry_candles)} if not filled. Cancel sooner if invalidated.</p>}
            {result.invalidation && <p className="rounded-xl border border-rose-300/20 bg-rose-300/[0.04] p-3 text-sm text-slate-200"><span className="font-semibold text-rose-200">Invalidation:</span> {result.invalidation}</p>}
            {confidenceScore !== null && <div className="rounded-xl border border-slate-700 bg-slate-950/50 p-4">
              <div className="flex justify-between text-xs font-semibold text-slate-300"><span>Confidence</span><span>{confidenceScore}/80</span></div>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-800"><div className="h-full rounded-full bg-cyan-300" style={{ width: `${confidenceScore / 80 * 100}%` }} /></div>
            </div>}
          </div>}
        </div>
      </section>

      {result.decision === 'NO_TRADE' && (result.support_resistance.support !== null || result.support_resistance.resistance !== null) && <section className="grid grid-cols-2 gap-3">
        {result.support_resistance.support !== null && <div className="rounded-xl border border-emerald-400/20 bg-emerald-500/[0.06] p-4"><p className="text-[10px] font-bold uppercase tracking-widest text-emerald-200">Support</p><p className="mt-1 font-mono text-lg font-bold text-white">{formatSignalPrice(result.symbol, result.support_resistance.support)}</p></div>}
        {result.support_resistance.resistance !== null && <div className="rounded-xl border border-rose-400/20 bg-rose-500/[0.06] p-4"><p className="text-[10px] font-bold uppercase tracking-widest text-rose-200">Resistance</p><p className="mt-1 font-mono text-lg font-bold text-white">{formatSignalPrice(result.symbol, result.support_resistance.resistance)}</p></div>}
      </section>}

      {result.decision !== 'NO_TRADE' && <section className="rounded-2xl border border-cyan-500/30 bg-gradient-to-br from-cyan-500/10 to-blue-500/10 p-4 sm:p-6">
        <div className="flex items-center gap-3"><Zap className="h-5 w-5 text-cyan-300" /><h3 className="text-lg font-bold text-white">Position Size Calculator</h3></div>
        {!positionSizeSupported ? <p className="mt-3 text-sm text-slate-400">Unavailable for this symbol.</p> : <>
          <p className="mt-2 text-xs leading-relaxed text-slate-400">USD account and standard contract assumptions; confirm your broker’s contract size before use.</p>
          <div className="mt-4 grid grid-cols-2 gap-3">
            <label className="text-xs font-semibold text-slate-300">Balance<input aria-label="Account balance" type="number" min="0" step="any" value={accountBalance} onChange={event => onAccountBalanceChange(event.target.value)} placeholder="e.g. 1000" className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2.5 text-sm text-white outline-none focus:border-cyan-400" /></label>
            <label className="text-xs font-semibold text-slate-300">Risk %<input aria-label="Risk percentage" type="number" min="0.01" max="100" step="0.1" value={riskPercent} onChange={event => onRiskPercentChange(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2.5 text-sm text-white outline-none focus:border-cyan-400" /></label>
          </div>
          <p className="mt-3 text-sm text-slate-300">Risk budget: <span className="font-bold text-white">{Number.isFinite(riskBudget) && riskBudget > 0 ? riskBudget.toFixed(2) : '—'}</span></p>
          <p className="mt-1 text-sm text-slate-300">Estimated size: <span className="font-bold text-cyan-200">{estimatedLots === null ? 'Enter balance and risk' : `${estimatedLots.toFixed(3)} lots`}</span></p>
        </>}
      </section>}

      {rationale.length > 0 && <section className="rounded-2xl border border-slate-700/60 bg-slate-800/60 p-4 sm:p-6">
        <h3 className="text-lg font-bold text-white">Analysis Reasoning</h3>
        <ul className="mt-3 space-y-2 text-sm leading-relaxed text-slate-300">{rationale.map((line, index) => <li key={`${index}-${line}`} className="flex gap-2"><span className="text-cyan-300">•</span><span>{line}</span></li>)}</ul>
      </section>}

      {result.warnings.length > 0 && <section className="flex items-start gap-3 rounded-xl border border-amber-400/30 bg-amber-500/10 p-4">
        <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-300" />
        <div><h3 className="text-sm font-bold text-amber-200">Important Warnings</h3><ul className="mt-1 space-y-1 text-sm leading-relaxed text-amber-100/80">{result.warnings.map((warning, index) => <li key={`${index}-${warning}`}>{warning}</li>)}</ul></div>
      </section>}

      {isAdmin && <section className="rounded-2xl border border-amber-400/40 bg-amber-400/10 p-4 sm:p-5">
        <p className="text-xs font-bold uppercase tracking-widest text-amber-300">Admin Confirmation</p>
        <p className="mt-2 text-sm text-slate-300">Admin confirmation is available only for validated BUY or SELL results.</p>
        <button type="button" disabled={!canPublish || !publishAvailable} className="mt-4 w-full rounded-xl bg-amber-400 px-5 py-3 font-black text-slate-950 disabled:cursor-not-allowed disabled:opacity-50">Send Confirm</button>
        {!publishAvailable && <p className="mt-3 text-sm text-amber-100/80">Signal publishing is unavailable on this server.</p>}
      </section>}

      {result.decision !== 'NO_TRADE' && <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <button onClick={onCopySignal} className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-500 px-5 py-3.5 text-sm font-extrabold text-white shadow-lg transition hover:from-cyan-400 hover:to-blue-400 sm:w-auto">
          {copyStatus === 'copied' ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
          {copyStatus === 'copied' ? 'Signal copied' : 'Copy signal'}
        </button>
        {copyStatus === 'failed' && <span role="status" className="text-xs text-rose-300">Clipboard access failed. Copy the levels manually.</span>}
      </div>}

      <details className="rounded-xl border border-slate-700/60 bg-slate-950/40 px-4 py-3 sm:px-5">
        <summary className="cursor-pointer list-none text-sm font-semibold text-slate-300">Details <span className="ml-1 text-xs font-normal text-slate-500">Technical evidence and raw reasons</span></summary>
        <div className="mt-4 space-y-3 text-xs leading-relaxed text-slate-400">
          <p><span className="text-slate-500">Bias:</span> {result.bias_1h}</p>
          <p><span className="text-slate-500">Entry structure:</span> {result.structure_15m}</p>
          {result.support_resistance.support !== null && <p><span className="text-slate-500">Support:</span> {formatSignalPrice(result.symbol, result.support_resistance.support)}{result.support_resistance.support_source ? ` · ${result.support_resistance.support_source}` : ''}</p>}
          {result.support_resistance.resistance !== null && <p><span className="text-slate-500">Resistance:</span> {formatSignalPrice(result.symbol, result.support_resistance.resistance)}{result.support_resistance.resistance_source ? ` · ${result.support_resistance.resistance_source}` : ''}</p>}
          {result.current_price !== null && <p><span className="text-slate-500">Visible current price:</span> {formatSignalPrice(result.symbol, result.current_price)}</p>}
          {result.screenshot_time && <p><span className="text-slate-500">Screenshot uploaded:</span> {new Date(result.screenshot_time).toLocaleString()}</p>}
          <p><span className="text-slate-500">Strategy version:</span> {result.strategy_version}</p>
          <p><span className="text-slate-500">Decision reason:</span> {result.reason}</p>
          {result.what_would_make_this_a_trade && <p><span className="text-slate-500">What may change this result:</span> {result.what_would_make_this_a_trade}</p>}
          {result.log_id === null && <p className="text-amber-300">This analysis was not added to history.</p>}
        </div>
      </details>
      <footer className="border-t border-slate-800 pt-4 text-center text-xs leading-relaxed text-slate-500">
        Educational analysis from screenshots only. No live price, news or volume checked. Not financial advice. Trading carries risk of loss.
      </footer>
    </div>
  );
}
