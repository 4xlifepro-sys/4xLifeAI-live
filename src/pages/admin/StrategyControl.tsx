import { AlertTriangle, Database, ShieldCheck } from 'lucide-react';

const STRATEGY_CONTROL_TEMPORARILY_UNAVAILABLE = true;

export default function StrategyControl() {
  return (
    <div className="space-y-6 text-white">
      <div className="rounded-2xl border border-amber-400/40 bg-amber-500/10 p-5">
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-300" />
          <div>
            <h2 className="font-bold">Automatic Strategy Control — Temporarily Unavailable</h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-300">Legacy strategy configuration, testing, activation, and background signal generation have been removed from the application interface. The screenshot analyzer currently returns NO TRADE only.</p>
          </div>
        </div>
      </div>
      <div className="rounded-2xl border border-[#202735] bg-[#11141A] p-5">
        <div className="flex items-center gap-2 font-bold"><Database className="h-4 w-4 text-slate-300" />Existing records are unchanged</div>
        <p className="mt-2 text-sm leading-relaxed text-slate-400">This page does not read or write strategy settings. Historical database records are preserved and no database migration or update is performed here.</p>
      </div>
      <div className="rounded-2xl border border-emerald-500/20 bg-emerald-500/5 p-5">
        <div className="flex items-center gap-2 font-bold text-emerald-200"><ShieldCheck className="h-4 w-4" />Current customer analysis mode</div>
        <p className="mt-2 text-sm leading-relaxed text-slate-300">Exactly two uploaded screenshots are sent together in one Gemini request. A single server-side engine returns NO TRADE without entry, stop loss, or targets.</p>
      </div>
      {!STRATEGY_CONTROL_TEMPORARILY_UNAVAILABLE && <span className="sr-only">Strategy controls available</span>}
    </div>
  );
}
