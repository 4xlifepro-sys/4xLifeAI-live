import type { ManagementStyle, LoggedOutcome, ScreenshotAnalysis, TradeTarget } from './chart-evidence-schema.js';
import { supabase } from './supabase.js';
import { resultForOutcome } from './screenshot-strategy.js';

const TABLE_NAME = 'chart_analysis_logs';
const OUTCOMES = new Set<LoggedOutcome>(['TP1_HIT', 'TP2_HIT', 'SL_HIT', 'EXPIRED', 'NEVER_TRIGGERED']);

export interface ChartAnalysisLogInput {
  strategy_version: string;
  symbol: string | null;
  screenshot_time: string | null;
  generated_at: string;
  decision: 'BUY' | 'SELL' | 'NO_TRADE';
  order_type: string | null;
  entry: number | null;
  stop_loss: number | null;
  take_profits: TradeTarget[];
  expiry_candles: number | null;
  management_style: ManagementStyle;
}

export interface ChartAnalysisLogStore {
  save(userId: string, analysis: ScreenshotAnalysis): Promise<{ id: string } | null>;
  list(userId: string): Promise<unknown[] | null>;
  updateOutcome(userId: string, id: string, outcome: LoggedOutcome, filled: boolean, tp1Hit: boolean): Promise<boolean>;
}

function riskReward(entry: number | null, stop: number | null, targets: unknown): number[] {
  if (entry === null || stop === null || Math.abs(entry - stop) <= 0 || !Array.isArray(targets)) return [];
  return targets.map(target => {
    const price = Number((target as Record<string, unknown>).price);
    return Number.isFinite(price) ? Math.abs(price - entry) / Math.abs(entry - stop) : NaN;
  });
}

export function createChartAnalysisLogStore(client = supabase): ChartAnalysisLogStore | null {
  if (!client) return null;
  return {
    async save(userId, analysis) {
      const row = {
        user_id: userId,
        strategy_version: analysis.strategyVersion,
        symbol: analysis.symbol,
        screenshot_time: analysis.screenshotTime,
        generated_at: analysis.generatedAt,
        decision: analysis.decision,
        order_type: analysis.orderType,
        entry: analysis.entry,
        stop_loss: analysis.stopLoss,
        take_profits: analysis.takeProfits,
        expiry_candles: analysis.expiryCandles,
        management_style: analysis.managementStyle,
        bias_1h: analysis.bias1h,
        structure_15m: analysis.structure15m,
        reason: analysis.reason,
        warnings: analysis.warnings,
        filled: null,
        tp1_hit: false,
        outcome: null,
        result_r: null,
      };
      const { data, error } = await client.from(TABLE_NAME).insert(row).select('id').single();
      if (error || !data?.id) {
        console.error('[chart-analysis] log insert failed:', error?.message || 'No inserted ID returned');
        return null;
      }
      return { id: String(data.id) };
    },

    async list(userId) {
      const { data, error } = await client.from(TABLE_NAME)
        .select('id,strategy_version,symbol,screenshot_time,generated_at,decision,order_type,entry,stop_loss,take_profits,expiry_candles,management_style,filled,tp1_hit,outcome,result_r')
        .eq('user_id', userId)
        .order('generated_at', { ascending: false })
        .limit(100);
      if (error) {
        console.error('[chart-analysis] log list failed:', error.message);
        return null;
      }
      return data || [];
    },

    async updateOutcome(userId, id, outcome, filled, tp1Hit) {
      if (!OUTCOMES.has(outcome) || (!filled && outcome !== 'EXPIRED' && outcome !== 'NEVER_TRIGGERED')) return false;
      const { data: existing, error: readError } = await client.from(TABLE_NAME)
        .select('decision,entry,stop_loss,take_profits,management_style')
        .eq('id', id)
        .eq('user_id', userId)
        .maybeSingle();
      if (readError || !existing || existing.decision === 'NO_TRADE') return false;
      const [tp1R, tp2R] = riskReward(existing.entry, existing.stop_loss, existing.take_profits);
      const managementStyle = String(existing.management_style || 'A') as ManagementStyle;
      const resultR = resultForOutcome(managementStyle, outcome, Number.isFinite(tp1R) ? tp1R : null, Number.isFinite(tp2R) ? tp2R : null, tp1Hit);
      const { data, error } = await client.from(TABLE_NAME)
        .update({ filled, tp1_hit: tp1Hit, outcome, result_r: resultR, updated_at: new Date().toISOString() })
        .eq('id', id)
        .eq('user_id', userId)
        .select('id')
        .maybeSingle();
      if (error) {
        console.error('[chart-analysis] outcome update failed:', error.message);
        return false;
      }
      return Boolean(data?.id);
    },
  };
}

export function summarizeChartAnalysisLogs(logs: Array<Record<string, unknown>>) {
  const knownFill = logs.filter(log => typeof log.filled === 'boolean');
  const completed = logs.filter(log => typeof log.result_r === 'number' && Number.isFinite(log.result_r));
  const wins = completed.filter(log => Number(log.result_r) > 0).length;
  return {
    strategy_version: 'v0.1',
    count: logs.length,
    fill_rate: knownFill.length ? knownFill.filter(log => log.filled === true).length / knownFill.length : null,
    completed_outcomes: completed.length,
    win_rate: completed.length ? wins / completed.length : null,
    average_r: completed.length ? completed.reduce((sum, log) => sum + Number(log.result_r), 0) / completed.length : null,
  };
}
