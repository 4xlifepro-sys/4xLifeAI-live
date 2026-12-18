import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, RefreshCw } from 'lucide-react';
import { supabase } from '../lib/supabase';

type AnalysisLog = {
  id: string;
  strategy_version: string;
  symbol: string | null;
  screenshot_time: string | null;
  generated_at: string;
  decision: 'BUY' | 'SELL' | 'NO_TRADE';
  order_type: string | null;
  entry: number | null;
  stop_loss: number | null;
  take_profits: Array<{ label: string; price: number; riskReward?: number }>;
  expiry_candles: number | null;
  management_style: 'A' | 'B' | 'C' | 'D';
  filled: boolean | null;
  tp1_hit: boolean;
  outcome: string | null;
  result_r: number | null;
};

type ChartStats = {
  count: number;
  fill_rate: number | null;
  completed_outcomes: number;
  win_rate: number | null;
  average_r: number | null;
  public_claims_allowed: boolean;
};

const outcomeOptions = [
  ['TP1_HIT', 'TP1 hit'],
  ['TP2_HIT', 'TP2 hit'],
  ['SL_HIT', 'Stop loss hit'],
  ['EXPIRED', 'Expired'],
  ['NEVER_TRIGGERED', 'Never triggered'],
] as const;

function percent(value: number | null): string {
  return value === null ? '—' : `${(value * 100).toFixed(1)}%`;
}

export default function ChartAnalysisStats() {
  const [logs, setLogs] = useState<AnalysisLog[]>([]);
  const [stats, setStats] = useState<ChartStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [savingId, setSavingId] = useState('');

  const loadLogs = async () => {
    setLoading(true);
    setError('');
    try {
      if (!supabase) throw new Error('Sign-in is not configured.');
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error('Please sign in again.');
      const response = await fetch('/api/chart-analyzer-beta/logs', { headers: { Authorization: `Bearer ${session.access_token}` } });
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(payload?.error || 'Analysis history is unavailable.');
      setLogs(Array.isArray(payload?.logs) ? payload.logs : []);
      setStats(payload?.stats || null);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Analysis history is unavailable.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void loadLogs(); }, []);

  const saveOutcome = async (log: AnalysisLog, outcome: string) => {
    setSavingId(log.id);
    setError('');
    try {
      if (!supabase) throw new Error('Sign-in is not configured.');
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error('Please sign in again.');
      const filled = outcome !== 'EXPIRED' && outcome !== 'NEVER_TRIGGERED';
      const tp1Hit = outcome === 'TP1_HIT' || outcome === 'TP2_HIT' || (outcome === 'SL_HIT' && log.tp1_hit);
      const response = await fetch(`/api/chart-analyzer-beta/logs/${encodeURIComponent(log.id)}/outcome`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ outcome, filled, tp1_hit: tp1Hit }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(payload?.error || 'Could not save this outcome.');
      await loadLogs();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Could not save this outcome.');
    } finally {
      setSavingId('');
    }
  };

  return (
    <div className="min-h-screen flex-1 bg-gradient-to-br from-slate-950 via-blue-950 to-slate-950 px-4 py-8 text-white sm:px-6">
      <main className="mx-auto max-w-6xl space-y-6">
        <header className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <Link to="/chart-analyzer-beta" className="inline-flex items-center gap-2 text-sm font-semibold text-cyan-300 hover:text-cyan-200"><ArrowLeft className="h-4 w-4" /> Chart Analyzer</Link>
            <h1 className="mt-3 text-3xl font-black">Strategy v0.1 log</h1>
            <p className="mt-1 text-sm text-slate-400">Private to your account. Outcomes are user-reported, not independently verified.</p>
          </div>
          <button onClick={() => void loadLogs()} className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-700 bg-slate-900 px-4 py-3 text-sm font-bold text-slate-200 hover:border-cyan-400"><RefreshCw className="h-4 w-4" /> Refresh</button>
        </header>

        {error && <div role="alert" className="rounded-xl border border-rose-400/30 bg-rose-500/10 p-4 text-sm text-rose-200">{error}</div>}

        <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5" aria-label="Strategy statistics">
          {[
            ['Saved analyses', stats?.count ?? '—'],
            ['Fill rate', percent(stats?.fill_rate ?? null)],
            ['Completed outcomes', stats?.completed_outcomes ?? '—'],
            ['Win rate', percent(stats?.win_rate ?? null)],
            ['Average R', stats?.average_r === null || stats?.average_r === undefined ? '—' : `${stats.average_r.toFixed(2)}R`],
          ].map(([label, value]) => <article key={label} className="rounded-2xl border border-slate-800 bg-slate-900/80 p-4"><p className="text-xs font-bold uppercase tracking-wide text-slate-400">{label}</p><p className="mt-2 text-2xl font-black text-cyan-200">{value}</p></article>)}
        </section>

        <p className="rounded-xl border border-amber-300/20 bg-amber-300/5 p-4 text-xs leading-relaxed text-amber-100">Statistics are descriptive only. No public performance claim is enabled until at least 50 outcomes have a calculable R result. The sample may still be biased or incomplete.</p>

        <section className="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/80">
          <div className="flex items-center justify-between border-b border-slate-800 px-4 py-4 sm:px-6"><h2 className="font-bold">Recent analyses</h2><span className="text-xs text-slate-500">Latest 100</span></div>
          {loading ? <p className="p-6 text-sm text-slate-400">Loading analysis history…</p> : logs.length === 0 ? <p className="p-6 text-sm text-slate-400">No saved analysis records yet.</p> : <div className="divide-y divide-slate-800">
            {logs.map(log => <article key={log.id} className="grid gap-4 p-4 sm:grid-cols-[1fr_1fr_1.2fr] sm:items-center sm:px-6">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2"><strong className="text-lg">{log.symbol || 'Unclear symbol'}</strong><span className={`rounded-full px-2.5 py-1 text-[11px] font-black ${log.decision === 'NO_TRADE' ? 'bg-amber-300/15 text-amber-200' : log.decision === 'BUY' ? 'bg-emerald-300/15 text-emerald-200' : 'bg-rose-300/15 text-rose-200'}`}>{log.decision}</span></div>
                <p className="mt-1 text-xs text-slate-400">{new Date(log.generated_at).toLocaleString()} · {log.strategy_version} · Style {log.management_style}</p>
                <p className="mt-1 text-xs text-slate-500">{log.entry === null ? 'No trade levels' : `Entry ${log.entry} · Stop ${log.stop_loss ?? '—'}`}{log.expiry_candles ? ` · expires after ${log.expiry_candles} 15M candles` : ''}</p>
              </div>
              <div className="text-sm text-slate-300">
                <p>Outcome: <strong className="text-white">{outcomeOptions.find(([value]) => value === log.outcome)?.[1] || 'Not recorded'}</strong></p>
                <p className="mt-1">Result: <strong className="text-cyan-200">{log.result_r === null ? 'Pending / not calculable' : `${log.result_r.toFixed(2)}R`}</strong></p>
              </div>
              <label className="text-xs font-semibold text-slate-400">Record outcome
                <select disabled={log.decision === 'NO_TRADE' || savingId === log.id} value={log.outcome || ''} onChange={event => { if (event.target.value) void saveOutcome(log, event.target.value); }} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-white disabled:opacity-50">
                  <option value="">Choose outcome</option>
                  {outcomeOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </label>
            </article>)}
          </div>}
        </section>
      </main>
    </div>
  );
}
