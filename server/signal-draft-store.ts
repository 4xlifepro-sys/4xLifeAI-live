import { supabase } from './supabase.js';

export interface DraftPayload {
  id?: string;
  pair?: string;
  strategy?: string;
  direction?: string;
  entry?: number | string | null;
  sl?: number | string | null;
  slMode?: string;
  slPips?: number | string | null;
  tpMultiples?: number[];
  timeframe?: string;
  marketStructure?: string;
  liquidity?: string;
  asianHighLow?: string;
  tradeType?: string;
  asianReaction?: string;
  confirmations?: { mss?: boolean; ocl?: boolean; qml?: boolean; rbs?: boolean; sbr?: boolean };
}

function nullableNumber(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export async function listAdminSignals(limit = 100) {
  if (!supabase) return { ok: false, error: 'Supabase not available', signals: [] };
  const { data, error } = await supabase
    .from('signals')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) return { ok: false, error: error.message, signals: [] };
  return { ok: true, signals: data || [] };
}

export async function listDrafts(adminEmail: string) {
  if (!supabase) return { ok: false, error: 'Supabase not available', drafts: [] };
  const { data, error } = await supabase
    .from('signal_drafts')
    .select('*')
    .ilike('admin_email', adminEmail.trim())
    .order('updated_at', { ascending: false });
  if (error) return { ok: false, error: error.message, drafts: [] };
  return { ok: true, drafts: data || [] };
}

export async function saveDraft(adminEmail: string, payload: DraftPayload) {
  if (!supabase) return { ok: false, error: 'Supabase not available' };
  const confirmations = payload.confirmations || {};
  const row = {
    admin_email: adminEmail.trim().toLowerCase(),
    pair: String(payload.pair || '').trim().toUpperCase().slice(0, 32) || null,
    strategy: payload.strategy || null,
    direction: payload.direction || null,
    ocl: null,
    entry: nullableNumber(payload.entry),
    sl: nullableNumber(payload.sl),
    sl_mode: payload.slMode || null,
    sl_pips: nullableNumber(payload.slPips),
    tp_multiples: Array.isArray(payload.tpMultiples) ? payload.tpMultiples.map(Number).filter(Number.isFinite) : [],
    confidence: null,
    timeframe: payload.timeframe || null,
    market_structure: payload.marketStructure || null,
    liquidity: payload.liquidity || null,
    asian_high_low: payload.asianHighLow || null,
    trade_type: payload.tradeType || null,
    asian_reaction: payload.asianReaction || null,
    confirmation_mss: Boolean(confirmations.mss),
    confirmation_ocl: Boolean(confirmations.ocl),
    confirmation_qml: Boolean(confirmations.qml),
    confirmation_rbs: Boolean(confirmations.rbs),
    confirmation_sbr: Boolean(confirmations.sbr),
    auto_confidence: null,
    auto_confidence_breakdown: null,
    auto_reason: null,
    updated_at: new Date().toISOString(),
  };

  if (payload.id) {
    const { data, error } = await supabase
      .from('signal_drafts')
      .update(row)
      .eq('id', payload.id)
      .eq('admin_email', adminEmail.trim().toLowerCase())
      .select('*')
      .maybeSingle();
    if (error) return { ok: false, error: error.message };
    return { ok: true, draft: data };
  }

  const { data, error } = await supabase.from('signal_drafts').insert([row]).select('*').maybeSingle();
  if (error) return { ok: false, error: error.message };
  return { ok: true, draft: data };
}

export async function deleteDraft(id: string, adminEmail: string) {
  if (!supabase) return { ok: false, error: 'Supabase not available' };
  const { error } = await supabase
    .from('signal_drafts')
    .delete()
    .eq('id', id)
    .eq('admin_email', adminEmail.trim().toLowerCase());
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}
