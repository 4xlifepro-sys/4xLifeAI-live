CREATE TABLE IF NOT EXISTS public.chart_analysis_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  strategy_version text NOT NULL,
  symbol text,
  screenshot_time timestamptz,
  generated_at timestamptz NOT NULL DEFAULT now(),
  decision text NOT NULL CHECK (decision IN ('BUY', 'SELL', 'NO_TRADE')),
  order_type text CHECK (order_type IN ('market', 'buy_limit', 'sell_limit')),
  entry double precision,
  stop_loss double precision,
  take_profits jsonb NOT NULL DEFAULT '[]'::jsonb,
  expiry_candles integer,
  management_style text NOT NULL CHECK (management_style IN ('A', 'B', 'C', 'D')),
  bias_1h text NOT NULL,
  structure_15m text NOT NULL,
  reason text NOT NULL,
  warnings jsonb NOT NULL DEFAULT '[]'::jsonb,
  filled boolean,
  tp1_hit boolean NOT NULL DEFAULT false,
  outcome text CHECK (outcome IN ('TP1_HIT', 'TP2_HIT', 'SL_HIT', 'EXPIRED', 'NEVER_TRIGGERED')),
  result_r double precision,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((decision = 'NO_TRADE' AND entry IS NULL AND stop_loss IS NULL) OR (decision IN ('BUY', 'SELL') AND entry > 0 AND stop_loss > 0))
);

CREATE INDEX IF NOT EXISTS chart_analysis_logs_user_generated_idx
  ON public.chart_analysis_logs (user_id, generated_at DESC);

ALTER TABLE public.chart_analysis_logs ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'chart_analysis_logs'
      AND policyname = 'chart_analysis_logs_select_own'
  ) THEN
    EXECUTE 'CREATE POLICY chart_analysis_logs_select_own ON public.chart_analysis_logs FOR SELECT TO authenticated USING (auth.uid() = user_id)';
  END IF;
END
$$;

GRANT SELECT ON TABLE public.chart_analysis_logs TO authenticated;
GRANT ALL ON TABLE public.chart_analysis_logs TO service_role;
