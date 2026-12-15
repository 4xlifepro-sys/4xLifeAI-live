import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react';
import { supabase } from '../../lib/supabase';

const NEW_SIGNAL_CREATION_TEMPORARILY_UNAVAILABLE = true;

type Draft = {
  id: string;
  pair: string | null;
  direction: string | null;
  entry: number | string | null;
  sl: number | string | null;
  timeframe: string | null;
  updated_at: string | null;
};

type SignalRecord = {
  id: string;
  pair: string | null;
  direction: string | null;
  status: string | null;
  entry_price: number | string | null;
  sl: number | string | null;
  created_at: string | null;
};

function formatDate(value: string | null | undefined) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString();
}

export default function SignalBuilder() {
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [history, setHistory] = useState<SignalRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [deletingId, setDeletingId] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error('Please sign in again.');
      const headers = { Authorization: `Bearer ${session.access_token}` };
      const [draftResponse, historyResponse] = await Promise.all([
        fetch('/api/admin/signal-builder/drafts', { headers }),
        fetch('/api/admin/signal-builder/history', { headers }),
      ]);
      const [draftData, historyData] = await Promise.all([
        draftResponse.json().catch(() => ({})),
        historyResponse.json().catch(() => ({})),
      ]);
      if (!draftResponse.ok) throw new Error(draftData.error || 'Unable to load saved drafts.');
      if (!historyResponse.ok) throw new Error(historyData.error || 'Unable to load signal history.');
      setDrafts(Array.isArray(draftData.drafts) ? draftData.drafts : []);
      setHistory(Array.isArray(historyData.signals) ? historyData.signals : []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load saved drafts and history.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const deleteDraft = async (id: string) => {
    setDeletingId(id);
    setError('');
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error('Please sign in again.');
      const response = await fetch(`/api/admin/signal-builder/drafts/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Unable to delete this saved draft.');
      setDrafts(current => current.filter(draft => draft.id !== id));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to delete this saved draft.');
    } finally {
      setDeletingId('');
    }
  };

  return (
    <div className="space-y-6 text-white">
      <div className="rounded-2xl border border-amber-400/40 bg-amber-500/10 p-5">
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-300" />
          <div>
            <h2 className="font-bold">Signal Builder — Temporarily Unavailable</h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-300">New signal analysis, trade calculations, and publication have been removed. Saved drafts can be viewed or deleted, and existing signal history remains available below.</p>
          </div>
        </div>
      </div>

      {error && <div role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-200">{error}</div>}

      <section className="overflow-hidden rounded-2xl border border-[#202735] bg-[#11141A]">
        <div className="flex items-center justify-between border-b border-[#202735] p-4 sm:p-5">
          <div>
            <h3 className="font-bold">Saved Drafts</h3>
            <p className="mt-1 text-xs text-slate-400">Historical draft data only. Drafts cannot be published from this page.</p>
          </div>
          <button onClick={() => void load()} disabled={loading} className="rounded-lg border border-[#202735] p-2 text-slate-300 hover:text-white disabled:opacity-50" aria-label="Refresh drafts and history">
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
        {loading ? <p className="p-5 text-sm text-slate-400">Loading saved records…</p> : drafts.length === 0 ? <p className="p-5 text-sm text-slate-400">No saved drafts.</p> : (
          <div className="divide-y divide-[#202735]">
            {drafts.map(draft => (
              <div key={draft.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <div className="font-mono text-sm font-bold">{draft.pair || 'Unspecified'}{draft.timeframe ? ` · ${draft.timeframe}` : ''}</div>
                  <div className="mt-1 text-xs text-slate-400">{draft.direction || 'No direction recorded'} · Entry {draft.entry ?? '—'} · SL {draft.sl ?? '—'}</div>
                  <div className="mt-1 text-xs text-slate-500">Updated {formatDate(draft.updated_at)}</div>
                </div>
                <button onClick={() => void deleteDraft(draft.id)} disabled={deletingId === draft.id} className="inline-flex items-center justify-center gap-2 self-start rounded-lg border border-rose-500/30 px-3 py-2 text-xs font-bold text-rose-300 hover:bg-rose-500/10 disabled:opacity-50 sm:self-auto">
                  <Trash2 className="h-3.5 w-3.5" />
                  {deletingId === draft.id ? 'Deleting…' : 'Delete draft'}
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="overflow-hidden rounded-2xl border border-[#202735] bg-[#11141A]">
        <div className="flex items-center gap-2 border-b border-[#202735] p-4 sm:p-5">
          <ShieldCheck className="h-4 w-4 text-emerald-300" />
          <div>
            <h3 className="font-bold">Existing Signal History</h3>
            <p className="mt-1 text-xs text-slate-400">Read-only records; existing status and tracking controls remain in Signal Management.</p>
          </div>
        </div>
        {loading ? <p className="p-5 text-sm text-slate-400">Loading signal history…</p> : history.length === 0 ? <p className="p-5 text-sm text-slate-400">No signal history is available.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-xs">
              <thead className="bg-[#0D1017] text-slate-400"><tr><th className="p-3">Instrument</th><th className="p-3">Direction</th><th className="p-3">Status</th><th className="p-3">Entry</th><th className="p-3">Stop loss</th><th className="p-3">Created</th></tr></thead>
              <tbody className="divide-y divide-[#202735]">
                {history.map(signal => (
                  <tr key={signal.id} className="text-slate-200">
                    <td className="p-3 font-mono">{signal.pair || '—'}</td>
                    <td className="p-3">{signal.direction || '—'}</td>
                    <td className="p-3">{signal.status || '—'}</td>
                    <td className="p-3 font-mono">{signal.entry_price ?? '—'}</td>
                    <td className="p-3 font-mono">{signal.sl ?? '—'}</td>
                    <td className="p-3">{formatDate(signal.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {!NEW_SIGNAL_CREATION_TEMPORARILY_UNAVAILABLE && <span className="sr-only">Signal creation available</span>}
    </div>
  );
}
