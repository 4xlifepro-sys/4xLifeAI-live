import type { Express, RequestHandler } from 'express';
import { supabase } from './supabase.js';
import { sendTelegramMessage } from './telegram.js';

const APPROVED_PAIRS = new Set(['XAUUSD', 'EURUSD', 'GBPUSD', 'USDJPY', 'AUDUSD', 'USDCAD', 'BTCUSD', 'ETHUSD', 'SOLUSD']);
const NEWS_COLUMNS = ['news_event', 'news_impact', 'news_time', 'news_prediction', 'news_probability', 'news_reason'] as const;

function normalizePair(value: unknown): string {
  const normalized = String(value || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (['XAUUSDM', 'GOLD', 'GOLDUSD', 'XAU'].includes(normalized)) return 'XAUUSD';
  return normalized;
}

function precisionFor(pair: string): number {
  if (pair === 'XAUUSD' || pair === 'XAGUSD') return 2;
  if (pair.endsWith('JPY')) return 3;
  if (/^[A-Z]{6}$/.test(pair)) return 5;
  return 2;
}

function positiveNumber(value: unknown): number | null {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

export function registerLegacyManualSignalRoute(app: Express, requireAdmin: RequestHandler): void {
  app.post('/api/admin/manual-signal/send', requireAdmin, async (req, res) => {
    try {
      if (!supabase) return res.status(503).json({ error: 'Signal publishing is unavailable.' });
      const analysis = req.body?.analysis;
      const pair = normalizePair(req.body?.pair || analysis?.instrument);
      if (!analysis || !APPROVED_PAIRS.has(pair)) return res.status(400).json({ error: 'Choose a supported instrument and valid analysis.' });

      const direction = String(analysis.trade || '').toUpperCase();
      if (direction !== 'BUY' && direction !== 'SELL') return res.status(400).json({ error: 'Only a validated BUY or SELL can be published.' });

      const entry = positiveNumber(analysis.entry);
      const screenshotPrice = positiveNumber(analysis.screenshotMarketPrice);
      const stopLoss = positiveNumber(analysis.stopLoss);
      const confidence = Math.min(80, Math.max(0, Number(analysis.confidence) || 0));
      if (entry === null || screenshotPrice === null || entry !== screenshotPrice || stopLoss === null) {
        return res.status(400).json({ error: 'A valid screenshot price, entry, and stop loss are required.' });
      }
      if (confidence < 65) return res.status(400).json({ error: 'Confidence below 65: setup must remain waiting.' });
      if ((direction === 'BUY' && stopLoss >= entry) || (direction === 'SELL' && stopLoss <= entry)) {
        return res.status(400).json({ error: 'Stop loss is on the wrong side of entry.' });
      }

      const risk = Math.abs(entry - stopLoss);
      const sign = direction === 'BUY' ? 1 : -1;
      const precision = precisionFor(pair);
      const target = (multiple: number) => Number((entry + sign * risk * multiple).toFixed(precision));
      const tp1 = target(1);
      const tp2 = target(2);
      const tp3 = target(3);
      const now = new Date().toISOString();
      const newsTime = analysis.newsTime && Number.isFinite(Date.parse(String(analysis.newsTime)))
        ? new Date(String(analysis.newsTime)).toISOString()
        : null;
      const hasFutureNews = Boolean(analysis.newsHasEvent && analysis.newsEvent && newsTime && Date.parse(newsTime) > Date.now());
      const confidenceTier = confidence >= 75 ? 'Strong' : confidence >= 70 ? 'Good' : 'Valid';
      const signalPayload: Record<string, unknown> = {
        pair,
        direction,
        bias: direction === 'BUY' ? 'BULLISH' : 'BEARISH',
        score: confidence,
        tier: confidenceTier,
        confidence: Math.min(10, Math.max(1, Math.round(confidence / 10))),
        entry_price: entry,
        sl: stopLoss,
        original_sl: stopLoss,
        tp1,
        tp2,
        tp3,
        created_at: now,
        status: 'LIVE',
        is_active: true,
        news_event: hasFutureNews ? String(analysis.newsEvent) : null,
        news_impact: hasFutureNews ? 'HIGH' : null,
        news_time: hasFutureNews ? newsTime : null,
        news_prediction: hasFutureNews ? String(analysis.newsPrediction || 'NEUTRAL').toUpperCase() : null,
        news_probability: hasFutureNews ? Math.max(50, Math.min(75, Number(analysis.newsProbability) || 50)) : null,
        news_reason: hasFutureNews ? String(analysis.newsReason || '') : null,
        reason: String(analysis.reasoning || 'Manual screenshot signal'),
      };

      await supabase.from('signals')
        .update({ status: 'CLOSED', is_active: false, closed_at: now, result: 'CANCELLED' })
        .eq('pair', pair)
        .in('status', ['LIVE', 'TP1_HIT', 'TP2_HIT'])
        .eq('is_active', true);

      let { error } = await supabase.from('signals').insert([signalPayload]);
      if (error && /news_(?:event|impact|time|prediction|probability|reason).*column|column.*news_(?:event|impact|time|prediction|probability|reason)/i.test(error.message)) {
        const compatiblePayload = { ...signalPayload };
        for (const column of NEWS_COLUMNS) delete compatiblePayload[column];
        ({ error } = await supabase.from('signals').insert([compatiblePayload]));
      }
      if (error) {
        console.error('[legacy-chart-analyzer] signal insert failed', { code: error.code || 'DATABASE_ERROR' });
        return res.status(503).json({ error: 'Signal publishing is temporarily unavailable.' });
      }

      const emoji = direction === 'BUY' ? '🟢' : '🔴';
      const message = `${emoji} <b>4xFiveAI MANUAL SIGNAL</b>\n\nPair: ${pair}\nSignal: ${direction}\n\nEntry: ${entry.toFixed(precision)}\nSL: ${stopLoss.toFixed(precision)}\nTP1: ${tp1.toFixed(precision)}\nTP2: ${tp2.toFixed(precision)}\nTP3: ${tp3.toFixed(precision)}\nRR: 1:1\nConfidence: ${confidence}/80\n\n${String(analysis.reasoning || '')}`;
      void sendTelegramMessage(message, process.env.TELEGRAM_VIP_CHAT_ID || undefined);
      return res.json({ success: true, signal: signalPayload });
    } catch (error) {
      const errorName = error instanceof Error ? error.name : 'UnknownError';
      console.error('[legacy-chart-analyzer] publish failed', { errorName });
      return res.status(500).json({ error: 'Signal publishing failed. Please try again.' });
    }
  });
}
