import { fetchCandles } from './live-market-feed.js';
import { getPipMultiplier } from './pip-utils.js';
import { supabase } from './supabase.js';
import { sendTelegramToVipAndFree } from './telegram.js';

const OPEN_SIGNAL_STATUSES = ['LIVE', 'TP1_HIT', 'TP2_HIT'];
const TELEGRAM_SIGNALS_DISABLED = process.env.DISABLE_TELEGRAM_SIGNALS === 'true';

export async function trackOpenSignals() {
  if (!supabase) return;
  const { data: signals, error } = await supabase
    .from('signals')
    .select('*')
    .eq('is_active', true)
    .in('status', OPEN_SIGNAL_STATUSES);
  if (error) {
    console.error('Open signal tracking error:', error.message);
    return;
  }
  for (const signal of signals || []) {
    const pair = String(signal.pair || '');
    if (!pair) continue;
    try {
      const candles = await fetchCandles(pair, signal.breakeven_at ? '1min' : '5min');
      if (!candles || candles.length < 2) continue;
      await trackSignalAgainstCandles(signal, candles);
    } catch (trackingError: any) {
      console.error(`Signal tracking failed for ${pair}:`, trackingError?.message || trackingError);
    }
  }
}

export async function trackSignalAgainstCandles(signal: any, candles: any[]) {
  const isLong = signal.direction === 'BUY' || signal.direction === 'LONG';
  const currentStatus = signal.status || 'LIVE';
  const stageTimestamp = signal.breakeven_at || (currentStatus === 'TP2_HIT'
    ? signal.tp2_hit_at || signal.created_at || signal.timestamp
    : currentStatus === 'TP1_HIT'
      ? signal.tp1_hit_at || signal.created_at || signal.timestamp
      : signal.created_at || signal.timestamp);
  const stageTime = new Date(stageTimestamp || 0).getTime();
  const trackableCandles = candles
    .filter((candle) => new Date(candle.timestamp).getTime() > stageTime)
    .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
  if (trackableCandles.length === 0) return;

  const pair = String(signal.pair || '');
  const pipSize = getPipMultiplier(pair);
  const entry = Number(signal.entry_price ?? signal.entry);
  const originalStop = Number(signal.original_sl ?? signal.sl);
  if (!Number.isFinite(entry) || !Number.isFinite(originalStop) || !Number.isFinite(pipSize) || pipSize <= 0) return;

  let trackedStatus = currentStatus;
  for (const candle of trackableCandles) {
    const high = Number(candle.high);
    const low = Number(candle.low);
    if (!Number.isFinite(high) || !Number.isFinite(low)) continue;

    const effectiveStopValue = signal.breakeven_at
      ? entry
      : trackedStatus === 'TP2_HIT'
        ? signal.tp1
        : trackedStatus === 'TP1_HIT'
          ? entry
          : originalStop;
    const effectiveStop = effectiveStopValue === null || effectiveStopValue === undefined || String(effectiveStopValue).trim() === ''
      ? NaN
      : Number(effectiveStopValue);
    const stopped = Number.isFinite(effectiveStop) && (isLong ? low <= effectiveStop : high >= effectiveStop);
    const configuredTargets = [
      { level: 'TP1' as const, index: 0, price: signal.tp1 },
      { level: 'TP2' as const, index: 1, price: signal.tp2 },
      { level: 'TP3' as const, index: 2, price: signal.tp3 },
    ].filter((target) => target.price !== null && target.price !== undefined && String(target.price).trim() !== '' && Number.isFinite(Number(target.price)));
    if (configuredTargets.length === 0) continue;

    const statusIndex = trackedStatus === 'TP2_HIT' ? 1 : trackedStatus === 'TP1_HIT' ? 0 : -1;
    const reachedTarget = (target: unknown) => target !== null && target !== undefined && String(target).trim() !== ''
      && Number.isFinite(Number(target)) && (isLong ? high >= Number(target) : low <= Number(target));
    let hitLevel: 'SL' | 'TP1' | 'TP2' | 'TP3' | null = null;
    let hitPrice = 0;

    if (stopped) {
      hitLevel = 'SL';
      hitPrice = effectiveStop;
    } else {
      const reachedTargets = configuredTargets.filter((target) => target.index > statusIndex && reachedTarget(target.price));
      const targetHit = reachedTargets[reachedTargets.length - 1];
      if (targetHit) {
        hitLevel = targetHit.level;
        hitPrice = Number(targetHit.price);
      }
    }
    if (!hitLevel) continue;

    const eventTime = new Date(candle.timestamp).toISOString();
    const update: Record<string, any> = { status: trackedStatus, is_active: true };
    const pipsAtLevel = (price: number) => Math.abs(price - entry) / pipSize;

    if (hitLevel === 'SL') {
      const securedTarget = trackedStatus === 'TP2_HIT' ? Number(signal.tp2) : trackedStatus === 'TP1_HIT' ? Number(signal.tp1) : null;
      const closedAtBreakEven = Boolean(signal.breakeven_at) && securedTarget === null;
      update.status = securedTarget !== null || closedAtBreakEven ? 'CLOSED' : 'STOP_LOSS_HIT';
      update.result = securedTarget !== null ? 'PARTIAL WIN' : closedAtBreakEven ? 'BREAKEVEN' : 'LOSS';
      update.is_active = false;
      update.closed_at = eventTime;
      if (securedTarget !== null) {
        update.pips_won = pipsAtLevel(securedTarget);
        update.pips_lost = 0;
      } else if (closedAtBreakEven) {
        update.pips_won = 0;
        update.pips_lost = 0;
      } else {
        update.pips_lost = pipsAtLevel(hitPrice);
      }
    } else {
      const target = configuredTargets.find((item) => item.level === hitLevel)!;
      for (const clearedTarget of configuredTargets) {
        if (clearedTarget.index > target.index) break;
        const timestampColumn = `${clearedTarget.level.toLowerCase()}_hit_at`;
        if (!signal[timestampColumn] || clearedTarget.index > statusIndex) update[timestampColumn] = eventTime;
      }
      const finalTarget = configuredTargets[configuredTargets.length - 1];
      const reachedFinalTarget = target.index === finalTarget.index;
      update.status = reachedFinalTarget ? (hitLevel === 'TP3' ? 'TP3_HIT' : 'CLOSED') : `${hitLevel}_HIT`;
      update.result = reachedFinalTarget ? 'WIN' : 'PARTIAL WIN';
      update.is_active = !reachedFinalTarget;
      update.pips_won = pipsAtLevel(hitPrice);
      update.pips_lost = 0;
      if (reachedFinalTarget) update.closed_at = eventTime;
      else trackedStatus = update.status;
    }

    const { data: updatedSignal, error } = await supabase
      .from('signals')
      .update(update)
      .eq('id', signal.id)
      .eq('is_active', true)
      .select('id')
      .maybeSingle();
    if (error) {
      console.error(`Signal tracker update failed for ${pair}:`, error.message);
      return;
    }
    if (!updatedSignal) return;
    if (signal.breakeven_at) {
      const securedTarget = trackedStatus === 'TP2_HIT' ? 'TP2' : trackedStatus === 'TP1_HIT' ? 'TP1' : null;
      const eventMessage = hitLevel === 'SL'
        ? securedTarget
          ? `${securedTarget} secured; remaining position closed at Entry for +${Number(update.pips_won || 0).toFixed(1)} pips.`
          : 'Closed at Entry: 0.0 pips.'
        : hitLevel === 'TP3'
          ? `TP3 reached at ${hitPrice}. Full target reached for +${Number(update.pips_won || 0).toFixed(1)} pips.`
          : `${hitLevel} reached at ${hitPrice}. Stop Loss remains at Entry; signal is ${update.is_active ? 'still active' : 'closed'}.`;
      if (TELEGRAM_SIGNALS_DISABLED) {
        console.log('[KILL SWITCH] Break-even tracking update blocked');
      } else {
        await sendTelegramToVipAndFree(
          `${hitLevel === 'SL' ? '🛡️' : '🎯'} <b>4xFiveAI — ${hitLevel === 'SL' ? 'BREAKEVEN EXIT' : `${hitLevel} REACHED`}</b>\n\n`
          + `Pair: ${pair}\n`
          + `Signal: ${isLong ? 'BUY' : 'SELL'}\n`
          + `Entry: ${entry}\n`
          + `Result: ${eventMessage}`,
        ).catch((telegramError) => console.error('[TELEGRAM] break-even signal update failed:', telegramError));
      }
    }
    if (!update.is_active) return;
  }
}

let trackingStarted = false;
export async function startExistingSignalTracker() {
  if (trackingStarted) return;
  trackingStarted = true;

  const runTrackingCycle = async () => {
    try {
      await trackOpenSignals();
    } catch (error: any) {
      console.error('Existing-signal tracking error:', error?.message || error);
    } finally {
      setTimeout(runTrackingCycle, 8000);
    }
  };
  void runTrackingCycle();
}
