import type { ScreenshotAnalysis } from './chart-evidence-schema.js';

export interface ChartAnalysisResponse {
  success: true;
  log_id: string | null;
  raw_gemini_json: unknown | null;
  analysis: {
    strategy_version: string;
    symbol: string | null;
    bias_1h: string;
    structure_15m: string;
    decision: 'BUY' | 'SELL' | 'NO_TRADE';
    order_type: string | null;
    entry: number | null;
    stop_loss: number | null;
    stop_distance: number | null;
    distance_unit: string | null;
    take_profits: Array<{ price: number; label: 'TP1' | 'TP2' | 'TP3'; risk_reward: number; distance: number; distance_unit: string }>;
    expiry_candles: number | null;
    invalidation: string | null;
    rationale: string[];
    confidence: 'low' | 'medium' | 'high' | null;
    warnings: string[];
    screenshot_time: string | null;
    generated_at: string;
    management_style: 'A' | 'B' | 'C' | 'D';
    current_price: number | null;
    support_resistance: { support: number | null; resistance: number | null; support_source: string | null; resistance_source: string | null };
    what_would_make_this_a_trade: string;
    reason: string;
  };
}

export function formatChartAnalysisResponse(result: ScreenshotAnalysis, logId: string | null, rawGeminiJson: unknown | null = null): ChartAnalysisResponse {
  return {
    success: true,
    log_id: logId,
    raw_gemini_json: rawGeminiJson,
    analysis: {
      strategy_version: result.strategyVersion,
      symbol: result.symbol,
      bias_1h: result.bias1h,
      structure_15m: result.structure15m,
      decision: result.decision,
      order_type: result.orderType,
      entry: result.entry,
      stop_loss: result.stopLoss,
      stop_distance: result.stopDistance,
      distance_unit: result.distanceUnit,
      take_profits: result.takeProfits.map(target => ({
        price: target.price,
        label: target.label,
        risk_reward: Number(target.riskReward.toFixed(2)),
        distance: target.distance,
        distance_unit: target.distanceUnit,
      })),
      expiry_candles: result.expiryCandles,
      invalidation: result.invalidation,
      rationale: result.rationale,
      confidence: result.confidence,
      warnings: result.warnings,
      screenshot_time: result.screenshotTime,
      generated_at: result.generatedAt,
      management_style: result.managementStyle,
      current_price: result.currentPrice,
      support_resistance: {
        support: result.supportResistance.support,
        resistance: result.supportResistance.resistance,
        support_source: result.supportResistance.supportSource,
        resistance_source: result.supportResistance.resistanceSource,
      },
      what_would_make_this_a_trade: result.whatWouldMakeThisATrade,
      reason: result.reason,
    },
  };
}
