import React, { useMemo, useState } from "react";
import { supabase } from "../lib/supabase";
import { useEffect } from "react";

/**
 * ============================================================================
 * 4xLifeAI — Professional Trading Terminal Dashboard
 * ============================================================================
 *
 * DESIGN DIRECTION: Institutional trading terminal (Bloomberg/Reuters-inspired),
 * not a generic SaaS dashboard. Dense, monospaced, amber/cyan accent system on
 * a near-black terminal background.
 *
 * HOW TO WIRE THIS UP (for the coding agent):
 * - Replace the `sampleData` object below with real data from your API.
 * - The component accepts a `data` prop matching the `DashboardData` shape.
 * - If no `data` prop is passed, it falls back to `sampleData` for preview.
 * - All colors/fonts are defined once in the <style> block — change tokens
 *   at the top of the CSS to re-theme everything at once.
 * ============================================================================
 */

// ---------------------------------------------------------------------------
// Types — match these to your real API response shape
// ---------------------------------------------------------------------------

type Trend = "BULL" | "BEAR" | "NEUTRAL";

interface WatchlistItem {
  pair: string;
  price: number;
  trend: Trend;
  changePct?: number; // 24h % change, optional
}

interface WatchlistGroup {
  label: string; // "FOREX" | "METALS" | "CRYPTO"
  code: string; // "FX" | "MT" | "CR" — short badge shown next to label
  items: WatchlistItem[];
}

interface ActiveSignal {
  id?: string;
  pair: string;
  direction: "LONG" | "SHORT";
  entry: number;
  sl: number;
  tp1: number;
  tp2: number;
  tp3?: number;
  confidence?: number;
  status: "profit" | "loss" | "pending" | "profit secured";
  tradeStatus?: string;
  statusPips?: number;
  breakEvenActive?: boolean;
  tier?: "Strong" | "Good" | "Valid";
  openedAgo: string; // e.g. "12m ago"
  news?: {
    event?: string;
    impact?: string;
    time?: string;
    lean?: string;
    probability?: number;
    reason?: string;
  };
  isAdmin?: boolean;
}

interface ClosedSignal {
  pair: string;
  direction: "LONG" | "SHORT";
  entry: number;
  exit: number;
  result: "win" | "loss" | "breakeven" | "invalid" | "cancelled";
  pips: number;
  closedAt: string; // e.g. "Jul 4, 14:20"
}

interface RecentSignal {
  id: string;
  pair: string;
  direction: "LONG" | "SHORT";
  entry: number;
  sl: number;
  tp1: number;
  status: string;
  isActive: boolean;
  openedAgo: string;
}

interface DashboardData {
  isAdmin?: boolean;
  brand: string;
  tagline: string;
  session: string; // "LONDON SESSION"
  pairCount: number;
  priceStatus: "available" | "unavailable";
  weekendMode?: string; // e.g. "Crypto & Metals only" — omit if not weekend
  clockUtc: string;
  stats: {
    winRate30d: number; // 0-100
    winRateTrend?: "up" | "down" | "flat";
    signalsThisMonth: number;
    signalsSince: string; // "Since Jul 1"
    wins: number;
    losses: number;
    activeCount: number;
    bullishCount: number;
    bearishCount: number;
    avgRR: number | null; // null renders as "1:--"
    totalPipsClosed: number;
  };
  activeSignals: ActiveSignal[];
  recentSignals: RecentSignal[];
  watchlist: WatchlistGroup[];
  history: ClosedSignal[];
}

// ---------------------------------------------------------------------------
// Sample data — used only when no `data` prop is supplied (preview mode)
// ---------------------------------------------------------------------------

const sampleData: DashboardData = {
  brand: "4xLifeAI",
  tagline: "Premium Signal Intelligence",
  session: "LONDON SESSION",
  pairCount: 10,
  priceStatus: "available",
  weekendMode: "Crypto & Metals only",
  clockUtc: "07:41:02 UTC",
  stats: {
    winRate30d: 47.3,
    winRateTrend: "up",
    signalsThisMonth: 62,
    signalsSince: "Since Jul 1",
    wins: 29,
    losses: 33,
    activeCount: 2,
    bullishCount: 4,
    bearishCount: 0,
    avgRR: 2.4,
    totalPipsClosed: 624,
  },
  activeSignals: [
    {
      pair: "XAUUSD",
      direction: "LONG",
      entry: 4175.07,
      sl: 4162.4,
      tp1: 4198.5,
      tp2: 4212.1,
      tp3: 4229.8,
      status: "profit",
      statusPips: 14,
      tier: "Strong",
      openedAgo: "18m ago",
    },
    {
      pair: "BTCUSD",
      direction: "LONG",
      entry: 62680.0,
      sl: 62210.0,
      tp1: 63400.0,
      tp2: 63920.0,
      status: "pending",
      tier: "Good",
      openedAgo: "4m ago",
    },
  ],
  recentSignals: [],
  watchlist: [
    {
      label: "FOREX",
      code: "FX",
      items: [
        { pair: "EURUSD", price: 1.1436, trend: "NEUTRAL", changePct: 0.02 },
        { pair: "GBPUSD", price: 1.2721, trend: "NEUTRAL", changePct: 0.05 },
        { pair: "USDJPY", price: 161.368, trend: "NEUTRAL", changePct: -0.11 },
        { pair: "AUDUSD", price: 0.6614, trend: "NEUTRAL", changePct: 0.03 },
        { pair: "USDCAD", price: 1.4203, trend: "NEUTRAL", changePct: 0.04 },
      ],
    },
    {
      label: "METALS",
      code: "MT",
      items: [
        { pair: "XAUUSD", price: 4175.07, trend: "BULL", changePct: 0.68 },
      ],
    },
    {
      label: "CRYPTO",
      code: "CR",
      items: [
        { pair: "BTCUSD", price: 62849.55, trend: "BULL", changePct: 1.12 },
        { pair: "ETHUSD", price: 1763.49, trend: "BULL", changePct: 0.87 },
        { pair: "SOLUSD", price: 143.82, trend: "BULL", changePct: 1.24 },
      ],
    },
  ],
  history: [
    { pair: "EURUSD", direction: "LONG", entry: 1.1402, exit: 1.1421, result: "win", pips: 19, closedAt: "Jul 4, 19:05" },
    { pair: "USDJPY", direction: "SHORT", entry: 161.88, exit: 161.62, result: "win", pips: 26, closedAt: "Jul 4, 16:40" },
    { pair: "GBPJPY", direction: "LONG", entry: 214.90, exit: 214.55, result: "loss", pips: -35, closedAt: "Jul 4, 12:15" },
    { pair: "XAUUSD", direction: "LONG", entry: 4148.20, exit: 4171.60, result: "win", pips: 234, closedAt: "Jul 4, 09:50" },
    { pair: "AUDNZD", direction: "SHORT", entry: 1.0821, exit: 1.0819, result: "breakeven", pips: 2, closedAt: "Jul 3, 22:30" },
    { pair: "USDCAD", direction: "LONG", entry: 1.4180, exit: 1.4152, result: "loss", pips: -28, closedAt: "Jul 3, 18:05" },
    { pair: "ETHUSD", direction: "LONG", entry: 1732.10, exit: 1758.40, result: "win", pips: 263, closedAt: "Jul 3, 14:22" },
  ],
};

// ---------------------------------------------------------------------------
// Formatting helpers
// ---------------------------------------------------------------------------

function fmtPrice(n: number): string {
  if (n >= 1000) return n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (n >= 100) return n.toFixed(3);
  return n.toFixed(n < 10 ? 5 : 4);
}

function trendClass(t: Trend): string {
  return t === "BULL" ? "x4-pill--bull" : t === "BEAR" ? "x4-pill--bear" : "x4-pill--neutral";
}

function newsCountdown(value?: string): string | null {
  if (!value) return null;
  const timestamp = new Date(value).getTime();
  if (!Number.isFinite(timestamp)) return null;
  const remaining = timestamp - Date.now();
  if (remaining <= 0 && remaining > -60 * 60 * 1000) return "LIVE NOW";
  if (remaining <= 0) return "RELEASED";
  const totalMinutes = Math.ceil(remaining / 60000);
  if (totalMinutes < 60) return `${totalMinutes}m`;
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return minutes ? `${hours}h ${minutes}m` : `${hours}h`;
}

function formatCountdown(value?: string): string | null {
  if (!value) return null;
  const release = new Date(value).getTime();
  if (!Number.isFinite(release)) return null;
  const remaining = release - Date.now();
  if (remaining <= 0) return "🟢 RELEASED";
  const totalSeconds = Math.floor(remaining / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return `${String(hours).padStart(2, "0")}h ${String(minutes).padStart(2, "0")}m ${String(seconds).padStart(2, "0")}s`;
}

const NEWS_DISPLAY_TIME_ZONE = "Europe/Athens";

function formatNewsDisplayTime(value: string, now: number): { displayTimezone: string; formattedDisplayTime: string } | null {
  const timestamp = new Date(value);
  if (!Number.isFinite(timestamp.getTime())) return null;
  const displayTimezone = NEWS_DISPLAY_TIME_ZONE;
  const formattedDisplayTime = new Intl.DateTimeFormat("en-US", {
    timeZone: displayTimezone,
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(timestamp);
  const remainingSeconds = Math.floor((timestamp.getTime() - now) / 1000);
  const countdownText = formatCountdown(value);
  console.log("[news-display]", {
    rawUtc: value,
    displayTimezone,
    formattedDisplayTime,
    remainingSeconds,
    countdownText,
  });
  return { displayTimezone, formattedDisplayTime };
}

function isValidNewsTime(value?: string): boolean {
  if (!value) return false;
  const timestamp = new Date(value).getTime();
  return Number.isFinite(timestamp) && timestamp > Date.now();
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export default function Dashboard({ data }: { data: DashboardData }) {
  const [clearState, setClearState] = useState<string | null>(null);
  const clearActiveSignals = async () => {
    setClearState("CLEARING...");
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error("Please sign in again");
      const response = await fetch("/api/admin/signals/clear", {
        method: "POST",
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      const result = await response.json().catch(() => null);
      if (!response.ok) throw new Error(result?.error || "Unable to clear signals");
      window.location.reload();
    } catch (error: any) {
      setClearState(error?.message || "Unable to clear signals");
    }
  };
  const d = data;

  const totalWatchlist = useMemo(
    () => d.watchlist.reduce((sum, g) => sum + g.items.length, 0),
    [d.watchlist]
  );

  return (
    <div className="x4-root">
      <style>{CSS}</style>

      {/* ---------------- Ticker strip (signature element) ---------------- */}
      <div className="x4-ticker" aria-hidden="true">
        <div className="x4-ticker__track">
          {[...d.watchlist.flatMap((g) => g.items), ...d.watchlist.flatMap((g) => g.items)].map(
            (item, i) => (
              <span className="x4-ticker__item" key={i}>
                <span className="x4-ticker__pair">{item.pair}</span>
                <span className={`x4-ticker__price x4-ticker__price--${item.trend.toLowerCase()}`}>{fmtPrice(item.price)}</span>
                <span className={`x4-ticker__chg ${item.changePct != null && item.changePct >= 0 ? "up" : "down"}`}>
                  {item.changePct != null ? `${item.changePct >= 0 ? "▲" : "▼"} ${Math.abs(item.changePct).toFixed(2)}%` : ""}
                </span>
              </span>
            )
          )}
        </div>
      </div>

      {/* ---------------- Header ---------------- */}
      <header className="x4-header">
        <div className="x4-header__left">
          <span className="x4-live-dot" />
          <span className="x4-brand">{d.brand}</span>
          <span className="x4-badge x4-badge--live">LIVE</span>
          <span className="x4-divider" />
          <span className="x4-session">{d.session}</span>
          <span className="x4-muted">{d.pairCount} PAIRS</span>
        </div>
        <div className="x4-header__right">
          <span className="x4-tradelog">TRADE LOG</span>
          <span className="x4-clock">{d.clockUtc}</span>
        </div>
      </header>

      {d.weekendMode && (
        <div className="x4-banner">
          <span className="x4-banner__tag">WEEKEND MODE</span>
          <span>{d.weekendMode}</span>
        </div>
      )}

      {/* ---------------- Trust strip ---------------- */}
      <div className="x4-trust">
        <div className="x4-trust__inner">
          <span className="x4-trust__item" role="status">
            <span className="x4-trust__icon">◆</span> Prices {d.priceStatus}
          </span>
          <span className="x4-trust__sep" />
          <span className="x4-trust__item">
            <span className="x4-trust__icon">◆</span> Every signal risk-managed with volatility-based SL
          </span>
          <span className="x4-trust__sep" />
          <span className="x4-trust__item">
            <span className="x4-trust__icon">◆</span> {totalWatchlist || d.pairCount} instruments scanned continuously
          </span>
          <span className="x4-trust__sep" />
          <span className="x4-trust__item">
            <span className="x4-trust__icon">◆</span> Full transparent trade history — wins and losses
          </span>
        </div>
      </div>

      <main className="x4-main">
        {data.isAdmin && (
          <button type="button" className="x4-clear-signals" onClick={clearActiveSignals} disabled={clearState === "CLEARING..."}>
            {clearState || "CLEAR ACTIVE SIGNALS — START FRESH"}
          </button>
        )}
        {/* ---------------- Stat cards ---------------- */}
        <section className="x4-stats" aria-label="Performance summary">
          <StatCard
            icon="◔"
            accent="cyan"
            label="WIN RATE"
            value={`${d.stats.winRate30d.toFixed(1)}%`}
            sub="Last 30 days"
            foot={`${d.stats.wins}W ${d.stats.losses}L`}
            trend={d.stats.winRateTrend}
          />
          <StatCard
            icon="⚡"
            accent="amber"
            label="SIGNALS THIS MONTH"
            value={String(d.stats.signalsThisMonth)}
            sub={d.stats.signalsSince}
            foot={`${d.stats.wins} wins, ${d.stats.losses} losses`}
          />
          <StatCard
            icon="●"
            accent="green"
            label="ACTIVE NOW"
            value={String(d.stats.activeCount)}
            sub="Scanning markets"
            foot={`${d.stats.bullishCount} bullish, ${d.stats.bearishCount} bearish`}
            pulse={d.stats.activeCount > 0}
          />
          <StatCard
            icon="⚖"
            accent="cyan"
            label="AVG RISK:REWARD"
            value={d.stats.avgRR != null ? `1:${d.stats.avgRR.toFixed(1)}` : "1:--"}
            sub="From closed trades"
            foot="Target profit ratio"
          />
        </section>

        {/* ---------------- Active signals ---------------- */}
        <section className="x4-section">
          <div className="x4-section__head">
            <h2>Active Signals</h2>
            <span className="x4-count">{d.activeSignals.length}</span>
          </div>

          {d.activeSignals.length === 0 ? (
            <div className="x4-empty">
              <div className="x4-empty__spinner" />
              <div className="x4-empty__title">No active signals</div>
              <div className="x4-empty__sub">Scanning {totalWatchlist} pairs in real-time</div>
            </div>
          ) : (
            <div className="x4-signals">
              {d.activeSignals.map((s, i) => (
                <ActiveSignalCard key={i} s={s} />
              ))}
            </div>
          )}
        </section>

        {/* ---------------- Recently published signals ---------------- */}
        <section className="x4-section">
          <div className="x4-section__head">
            <h2>Recently Published Signals</h2>
            <span className="x4-muted">Latest {d.recentSignals.length}</span>
          </div>

          {d.recentSignals.length === 0 ? (
            <div className="x4-table x4-published-empty">No published signals yet.</div>
          ) : (
            <div className="x4-table">
              <div className="x4-published__head">
                <span>PAIR</span>
                <span>DIR</span>
                <span>ENTRY</span>
                <span>SL</span>
                <span>TP1</span>
                <span>STATUS</span>
                <span>CREATED</span>
              </div>
              {d.recentSignals.map((signal) => (
                <div className="x4-published__row" key={signal.id || `${signal.pair}-${signal.openedAgo}`}>
                  <span className="x4-table__pair">{signal.pair}</span>
                  <span className={`x4-dir ${signal.direction === "LONG" ? "long" : "short"}`}>{signal.direction}</span>
                  <span>{fmtPrice(signal.entry)}</span>
                  <span>{fmtPrice(signal.sl)}</span>
                  <span>{fmtPrice(signal.tp1)}</span>
                  <span className={`x4-result ${signal.isActive ? "x4-result--win" : "x4-result--breakeven"}`}>{signal.status}</span>
                  <span className="x4-muted">{signal.openedAgo}</span>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* ---------------- Watchlist ---------------- */}
        <section className="x4-section">
          <div className="x4-section__head">
            <h2>Market Watchlist</h2>
          </div>

          {d.priceStatus === "unavailable" && <p className="x4-prices-unavailable" role="status">Prices unavailable</p>}

          {d.watchlist.map((group) => (
            <div className="x4-group" key={group.label}>
              <div className="x4-group__label">
                <span className="x4-group__code">{group.code}</span>
                {group.label} <span className="x4-muted">({group.items.length})</span>
              </div>
              <div className="x4-rows">
                {group.items.map((item) => (
                  <div className="x4-row" key={item.pair}>
                    <div className="x4-row__top">
                      <span className="x4-row__pair">{item.pair}</span>
                      <span className={`x4-pill ${trendClass(item.trend)}`}>{item.trend}</span>
                    </div>
                    <div className="x4-row__bottom">
                      <span className={`x4-row__price x4-row__price--${item.trend.toLowerCase()}`}>{fmtPrice(item.price)}</span>
                      {item.changePct != null && (
                        <span className={`x4-row__chg ${item.changePct >= 0 ? "up" : "down"}`}>
                          {item.changePct >= 0 ? "+" : ""}
                          {item.changePct.toFixed(2)}%
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </section>

        {/* ---------------- History ---------------- */}
        <section className="x4-section">
          <div className="x4-section__head">
            <h2>Recent Signal History</h2>
            <span className="x4-muted">Last {d.history.length} closed</span>
          </div>

          <div className="x4-table">
            <div className="x4-table__head">
              <span>PAIR</span>
              <span>DIR</span>
              <span>ENTRY</span>
              <span>EXIT</span>
              <span>RESULT</span>
              <span>PIPS</span>
              <span>CLOSED</span>
            </div>
            {d.history.map((h, i) => (
              <div className="x4-table__row" key={i}>
                <span className="x4-table__pair">{h.pair}</span>
                <span className={`x4-dir ${h.direction === "LONG" ? "long" : "short"}`}>{h.direction}</span>
                <span>{fmtPrice(h.entry)}</span>
                <span>{fmtPrice(h.exit)}</span>
                <span className={`x4-result x4-result--${h.result}`}>
                  {h.result === "win" ? "WIN" : h.result === "loss" ? "LOSS" : h.result === "invalid" ? "INVALID" : h.result === "cancelled" ? "CANCELLED" : "B/E"}
                </span>
                <span className={h.pips >= 0 ? "up" : "down"}>
                  {h.pips >= 0 ? "+" : ""}
                  {h.pips}
                </span>
                <span className="x4-muted">{h.closedAt}</span>
              </div>
            ))}
          </div>
        </section>
      </main>

      <footer className="x4-footer">
        <span className="x4-footer__brand">
          <strong>{d.brand}</strong> <span className="x4-muted">| {d.tagline}</span>
        </span>
        <span className="x4-muted">
          Status: <span className="x4-node-dot" /> ACTIVE NODE
        </span>
        <span className="x4-muted">© {new Date().getFullYear()} {d.brand}. All rights reserved.</span>
      </footer>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

function StatCard({
  label,
  value,
  sub,
  foot,
  trend,
  pulse,
  icon,
  accent,
}: {
  label: string;
  value: string;
  sub: string;
  foot: string;
  trend?: "up" | "down" | "flat";
  pulse?: boolean;
  icon?: string;
  accent?: "cyan" | "amber" | "green";
}) {
  return (
    <div className={`x4-card x4-card--${accent || "cyan"}`}>
      <div className="x4-card__label">
        {icon && <span className="x4-card__icon">{icon}</span>}
        {label}
        {trend && trend !== "flat" && (
          <span className={`x4-card__trend ${trend}`}>{trend === "up" ? "▲" : "▼"}</span>
        )}
      </div>
      <div className={`x4-card__value ${pulse ? "x4-pulse-text" : ""}`}>{value}</div>
      <div className="x4-card__sub">{sub}</div>
      <div className="x4-card__foot">{foot}</div>
    </div>
  );
}

function ActiveSignalCard({ s }: { s: ActiveSignal }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const countdown = newsCountdown(s.news?.time);
  const releaseCountdown = formatCountdown(s.news?.time);
  const formattedNewsTime = s.news?.time ? formatNewsDisplayTime(s.news.time, now) : null;
  const releaseMs = s.news?.time ? new Date(s.news.time).getTime() : NaN;
  const withinDangerWindow = Number.isFinite(releaseMs) && Math.abs(releaseMs - now) <= 30 * 60 * 1000;
  const [copiedLevel, setCopiedLevel] = useState<string | null>(null);
  const [manualAction, setManualAction] = useState<string | null>(null);
  const [manualError, setManualError] = useState<string | null>(null);
  const statusLabel =
    s.tradeStatus === "TP2_HIT"
      ? "TP2 secured - waiting for TP3"
      : s.tradeStatus === "TP1_HIT"
      ? "TP1 secured - waiting for TP2 / TP3"
      : s.breakEvenActive
      ? "Stop at Entry - monitoring for breakeven"
      : s.status === "profit"
      ? `Live market +${s.statusPips ?? 0} pips`
      : s.status === "loss"
      ? `Live market -${s.statusPips ?? 0} pips`
      : "Live - waiting for TP1";

  const copyLevel = (label: string, value: number) => {
    navigator.clipboard.writeText(String(value));
    setCopiedLevel(label);
    setTimeout(() => setCopiedLevel(null), 1500);
  };

  // Qualitative progress toward targets based on which TP has been secured
  const progressPct =
    s.tradeStatus === "TP2_HIT" ? 85 : s.tradeStatus === "TP1_HIT" ? 55 : s.status === "profit" ? 30 : s.status === "loss" ? 0 : 10;
  const pipsMoved = s.statusPips ?? 0;
  const nextTarget = s.tradeStatus === "TP1_HIT" ? "TP2" : s.tradeStatus === "TP2_HIT" ? "TP3" : "TP1";
  const markTarget = async (level: "SL" | "TP1" | "TP2" | "TP3" | "BE") => {
    if (!s.id || manualAction) return;
    setManualAction(level);
    setManualError(null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error("Please sign in again before marking a target");
      const response = await fetch(`/api/admin/signals/${encodeURIComponent(s.id)}/mark-tp`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ level }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok) throw new Error(result?.error || "Unable to update signal");
      window.location.reload();
    } catch (error: any) {
      setManualError(error?.message || "Unable to update signal");
      setManualAction(null);
    }
  };

  const moveStopToEntry = async () => {
    if (!s.id || manualAction || s.breakEvenActive) return;
    if (!window.confirm(`Move ${s.pair} Stop Loss to Entry (${s.entry})? The signal stays active and both Telegram channels will be notified.`)) return;
    setManualAction("MOVE_SL_TO_ENTRY");
    setManualError(null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error("Please sign in again before moving the Stop Loss");
      const response = await fetch(`/api/admin/signals/${encodeURIComponent(s.id)}/move-sl-to-entry`, {
        method: "POST",
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      const result = await response.json().catch(() => null);
      if (!response.ok) throw new Error(result?.error || "Unable to move Stop Loss to Entry");
      if (result?.telegramSent === false) window.alert("The Stop Loss moved to Entry, but a Telegram channel update failed.");
      window.location.reload();
    } catch (error: any) {
      setManualError(error?.message || "Unable to move Stop Loss to Entry");
      setManualAction(null);
    }
  };

  const cancelSignal = async () => {
    if (!s.id || manualAction) return;
    if (!window.confirm("Cancel this signal immediately? It will be hidden from Active Signals and marked CANCELLED.")) return;
    setManualAction("CANCEL");
    setManualError(null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error("Please sign in again before cancelling a signal");
      const response = await fetch(`/api/admin/signals/${encodeURIComponent(s.id)}/cancel`, {
        method: "POST",
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      const result = await response.json().catch(() => null);
      if (!response.ok) throw new Error(result?.error || "Unable to cancel signal");
      window.location.reload();
    } catch (error: any) {
      setManualError(error?.message || "Unable to cancel signal");
      setManualAction(null);
    }
  };

  const sendToTelegramChannel = async (channel: "FREE" | "VIP") => {
    if (!s.id || manualAction) return;
    setManualAction(`TELEGRAM_${channel}`);
    setManualError(null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error("Please sign in again before sending to Telegram");
      const response = await fetch(`/api/admin/signals/${encodeURIComponent(s.id)}/send-telegram-channel`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ channel }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok) throw new Error(result?.error || "Unable to send Telegram message");
      setManualAction(null);
    } catch (error: any) {
      setManualError(error?.message || "Unable to send Telegram message");
      setManualAction(null);
    }
  };

  return (
    <div className="x4-signal">
      <div className="x4-signal__top">
        <span className="x4-signal__pair">{s.pair}</span>
        <span className={`x4-dir ${s.direction === "LONG" ? "long" : "short"}`}>{s.direction}</span>
        {s.tier && <span className={`x4-tier x4-tier--${s.tier.toLowerCase()}`}>{s.tier}</span>}
        <span className="x4-muted x4-signal__time">{s.openedAgo}</span>
      </div>
      <div className="x4-signal__progress">
        <div className="x4-signal__progress-track">
          <div
            className={`x4-signal__progress-fill x4-signal__progress-fill--${s.status}`}
            style={{ width: `${progressPct}%` }}
          />
        </div>
        <span className="x4-signal__progress-label">
          {s.status === "profit" ? `+${pipsMoved} toward TP1` : s.status === "loss" ? "Near SL" : "Awaiting move"}
        </span>
      </div>
      <div className="x4-signal__levels">
        <Level label="ENTRY" value={s.entry} copied={copiedLevel === "ENTRY"} onCopy={copyLevel} />
        <Level label={s.breakEvenActive ? "SL (BE)" : "SL"} value={s.sl} copied={copiedLevel === "SL"} onCopy={copyLevel} />
        <Level label="TP1" value={s.tp1} copied={copiedLevel === "TP1"} onCopy={copyLevel} />
        <Level label="TP2" value={s.tp2} copied={copiedLevel === "TP2"} onCopy={copyLevel} />
        {s.tp3 != null && <Level label="TP3" value={s.tp3} copied={copiedLevel === "TP3"} onCopy={copyLevel} />}
        {s.confidence != null && (
          <div className="x4-signal__confidence">
            <span className="x4-signal__confidence-label">CONFIDENCE</span>
            <strong>{s.confidence}%</strong>
          </div>
        )}
        {s.news?.event && (
          <div className="x4-signal__news x4-signal__news--compact">
            <span className="x4-signal__news-icon">NEWS</span>
            <span className="x4-signal__news-event">{s.news.event}</span>
            {isValidNewsTime(s.news.time) && formattedNewsTime && <span className="x4-signal__news-time">{formattedNewsTime.formattedDisplayTime}</span>}
            {isValidNewsTime(s.news.time) && releaseCountdown && (
              <span className={`x4-signal__news-countdown ${withinDangerWindow ? "x4-signal__news-countdown--danger" : ""}`} key={now}>
                {releaseCountdown === "🟢 RELEASED"
                  ? releaseCountdown
                  : withinDangerWindow
                  ? `⚠️ HIGH IMPACT — DANGER WINDOW · ⏱ ${releaseCountdown}`
                  : `⏱ ${releaseCountdown} until release`}
              </span>
            )}
            {s.news.lean && <span className={`x4-signal__news-lean x4-signal__news-lean--${s.news.lean.toLowerCase()}`}>→ {s.news.lean}</span>}
            {s.news.probability && <span className="x4-signal__news-probability">📊 {s.news.probability}%</span>}
            {s.news.impact && <span className={`x4-signal__news-impact x4-signal__news-impact--${s.news.impact.toLowerCase()}`}>⚠ {s.news.impact === 'HIGH' ? 'big move' : s.news.impact}</span>}
            {s.news.reason && <span className="x4-signal__news-reason">{s.news.reason}</span>}
          </div>
        )}
      </div>
      <div className={`x4-signal__status x4-signal__status--${s.status}`}>{statusLabel}</div>
      {s.isAdmin && s.id && (
        <div className="x4-signal__manual">
          <div className="x4-signal__manual-title">ADMIN TRADE CONTROL</div>
          <button type="button" className="x4-signal__manual-button x4-signal__manual-button--telegram" onClick={() => sendToTelegramChannel("FREE")} disabled={manualAction !== null}>
            {manualAction === "TELEGRAM_FREE" ? "SENDING..." : "SEND TO FREE CHANNEL"}
          </button>
          <button type="button" className="x4-signal__manual-button x4-signal__manual-button--telegram" onClick={() => sendToTelegramChannel("VIP")} disabled={manualAction !== null}>
            {manualAction === "TELEGRAM_VIP" ? "SENDING..." : "SEND TO VIP CHANNEL"}
          </button>
          <button type="button" className="x4-signal__manual-button x4-signal__manual-button--sl" onClick={() => markTarget("SL")} disabled={manualAction !== null}>
            {manualAction === "SL" ? "UPDATING..." : "MARK SL HIT"}
          </button>
          {s.breakEvenActive ? (
            <button type="button" className="x4-signal__manual-button x4-signal__manual-button--be" disabled>
              STOP AT ENTRY ACTIVE
            </button>
          ) : (
            <button type="button" className="x4-signal__manual-button x4-signal__manual-button--be" onClick={moveStopToEntry} disabled={manualAction !== null}>
              {manualAction === "MOVE_SL_TO_ENTRY" ? "MOVING SL TO ENTRY..." : "MOVE SL TO ENTRY"}
            </button>
          )}
          {(["TP1_HIT", "TP2_HIT"].includes(s.tradeStatus || "") || s.status === "profit" || s.status === "profit secured") && (
            <button type="button" className="x4-signal__manual-button x4-signal__manual-button--be" onClick={() => markTarget("BE")} disabled={manualAction !== null}>
              {manualAction === "BE" ? "CLOSING AT ENTRY..." : "CLOSE REMAINING AT ENTRY"}
            </button>
          )}
          {(["TP1", "TP2", "TP3"] as const).map((level) => (
            <button key={level} type="button" className={`x4-signal__manual-button ${level === nextTarget ? "is-next" : ""}`} onClick={() => markTarget(level)} disabled={level !== nextTarget || manualAction !== null}>
              {manualAction === level ? "UPDATING..." : `MARK ${level} HIT`}
            </button>
          ))}
          <button type="button" className="x4-signal__manual-button x4-signal__manual-button--cancel" onClick={cancelSignal} disabled={manualAction !== null}>
            {manualAction === "CANCEL" ? "CANCELLING..." : "CANCEL SIGNAL"}
          </button>
          {manualError && <div className="x4-signal__manual-error">{manualError}</div>}
        </div>
      )}
    </div>
  );
}

function Level({
  label,
  value,
  muted,
  copied,
  onCopy,
}: {
  label: string;
  value: number;
  muted?: boolean;
  copied?: boolean;
  onCopy?: (label: string, value: number) => void;
}) {
  return (
    <div className={`x4-level ${muted ? "x4-level--muted" : ""}`}>
      <span className="x4-level__label">{label}</span>
      <span className="x4-level__row">
        <span className="x4-level__value">{fmtPrice(value)}</span>
        <button
          type="button"
          className={`x4-level__copy ${copied ? "copied" : ""}`}
          onClick={() => onCopy?.(label, value)}
          title={`Copy ${label}`}
        >
          {copied ? "✓" : "⧉"}
        </button>
      </span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Styles — design tokens live at the top; change these to re-theme
// ---------------------------------------------------------------------------

const CSS = `
:root {
  --x4-bg: #05080d;
  --x4-panel: rgba(14, 20, 30, 0.88);
  --x4-panel-2: rgba(18, 26, 38, 0.92);
  --x4-line: rgba(50, 63, 84, 0.62);
  --x4-text: #e7eaee;
  --x4-text-dim: #7c8794;
  --x4-amber: #ffb020;
  --x4-cyan: #4fd1e8;
  --x4-green: #33d17a;
  --x4-red: #ff5c5c;
  --x4-font-display: 'IBM Plex Sans', 'Segoe UI', sans-serif;
  --x4-font-mono: 'IBM Plex Mono', 'SF Mono', Consolas, monospace;
}

.x4-root {
  background:
    radial-gradient(circle at 12% 0%, rgba(0, 209, 255, 0.10), transparent 28%),
    radial-gradient(circle at 86% 10%, rgba(34, 197, 94, 0.08), transparent 26%),
    linear-gradient(180deg, #05080d 0%, #070b12 42%, #030509 100%);
  color: var(--x4-text);
  font-family: var(--x4-font-display);
  min-height: 100%;
  width: 100%;
}

.x4-muted { color: var(--x4-text-dim); }
.x4-prices-unavailable {
  margin-top: 12px;
  padding: 12px 14px;
  border: 1px solid var(--x4-line);
  border-radius: 8px;
  color: var(--x4-text-dim);
  font-size: 13px;
}
.up { color: var(--x4-green); }
.down { color: var(--x4-red); }

/* Ticker */
.x4-ticker {
  overflow: hidden;
  white-space: nowrap;
  background: #000;
  border-bottom: 1px solid var(--x4-line);
  height: 28px;
  display: flex;
  align-items: center;
}
.x4-ticker__track {
  display: inline-flex;
  animation: x4-scroll 40s linear infinite;
}
@media (prefers-reduced-motion: reduce) {
  .x4-ticker__track { animation: none; }
}
@keyframes x4-scroll {
  from { transform: translateX(0); }
  to { transform: translateX(-50%); }
}
.x4-ticker__item {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 0 16px;
  font-family: var(--x4-font-mono);
  font-size: 11px;
  border-right: 1px solid var(--x4-line);
}
.x4-ticker__pair { color: var(--x4-text-dim); letter-spacing: 0.5px; }
.x4-ticker__price { color: var(--x4-text); font-weight: 600; }
.x4-ticker__price--bull { color: var(--x4-green); }
.x4-ticker__price--bear { color: var(--x4-red); }
.x4-ticker__price--neutral { color: var(--x4-text); }
.x4-ticker__chg.up { color: var(--x4-green); }
.x4-ticker__chg.down { color: var(--x4-red); }

/* Header */
.x4-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 16px;
  border-bottom: 1px solid var(--x4-line);
}
.x4-header__left, .x4-header__right {
  display: flex;
  align-items: center;
  gap: 12px;
}
.x4-live-dot {
  width: 8px; height: 8px; border-radius: 50%;
  background: var(--x4-green);
  box-shadow: 0 0 0 0 rgba(51,209,122,0.5);
  animation: x4-pulse-dot 2s infinite;
}
@keyframes x4-pulse-dot {
  0% { box-shadow: 0 0 0 0 rgba(51,209,122,0.55); }
  70% { box-shadow: 0 0 0 6px rgba(51,209,122,0); }
  100% { box-shadow: 0 0 0 0 rgba(51,209,122,0); }
}
.x4-brand {
  font-weight: 700;
  font-size: 17px;
  letter-spacing: -0.2px;
}
.x4-badge {
  font-family: var(--x4-font-mono);
  font-size: 10px;
  font-weight: 700;
  padding: 2px 6px;
  border-radius: 3px;
  letter-spacing: 0.5px;
}
.x4-badge--live {
  background: rgba(51,209,122,0.12);
  color: var(--x4-green);
  border: 1px solid rgba(51,209,122,0.35);
}
.x4-divider {
  width: 1px; height: 16px; background: var(--x4-line);
}
.x4-session {
  color: var(--x4-cyan);
  font-family: var(--x4-font-mono);
  font-size: 12px;
  letter-spacing: 0.5px;
}
.x4-tradelog {
  font-family: var(--x4-font-mono);
  font-size: 11px;
  letter-spacing: 1px;
  color: var(--x4-text-dim);
  border: 1px solid var(--x4-line);
  padding: 4px 10px;
  border-radius: 4px;
}
.x4-clock {
  font-family: var(--x4-font-mono);
  font-size: 12px;
  color: var(--x4-text-dim);
}

/* Weekend banner */
.x4-banner {
  background: rgba(255,176,32,0.08);
  border-bottom: 1px solid rgba(255,176,32,0.25);
  color: var(--x4-amber);
  font-size: 12px;
  padding: 6px 16px;
  display: flex;
  gap: 8px;
  font-family: var(--x4-font-mono);
}
.x4-banner__tag { font-weight: 700; letter-spacing: 0.5px; }

/* Trust strip */
.x4-trust {
  background: linear-gradient(90deg, rgba(79,209,232,0.06), rgba(51,209,122,0.05), rgba(255,176,32,0.05));
  border-bottom: 1px solid var(--x4-line);
  padding: 6px 16px;
  overflow-x: auto;
}
.x4-trust__inner {
  display: flex;
  align-items: center;
  gap: 14px;
  max-width: 1400px;
  margin: 0 auto;
  white-space: nowrap;
}
.x4-trust__item {
  font-size: 11.5px;
  color: var(--x4-text-dim);
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-family: var(--x4-font-mono);
}
.x4-trust__icon { color: var(--x4-cyan); font-size: 8px; }
.x4-trust__sep {
  width: 1px;
  height: 12px;
  background: var(--x4-line);
  flex: 0 0 auto;
}
@media (max-width: 900px) {
  .x4-trust__sep:nth-of-type(n+2) { display: none; }
}

.x4-main {
  padding: 16px;
  max-width: 1400px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 18px;
}

/* Stat cards */
.x4-stats {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 10px;
}
@media (max-width: 900px) {
  .x4-stats { grid-template-columns: repeat(2, 1fr); }
}
.x4-card {
  background: var(--x4-panel);
  border: 1px solid var(--x4-line);
  border-radius: 8px;
  padding: 12px 14px;
  position: relative;
  overflow: hidden;
  transition: border-color 0.2s ease, transform 0.2s ease;
}
.x4-card::before {
  content: "";
  position: absolute;
  top: 0; left: 0; right: 0;
  height: 2px;
  background: var(--x4-accent-color, var(--x4-cyan));
  opacity: 0.7;
}
.x4-card:hover {
  border-color: rgba(120, 140, 165, 0.5);
  transform: translateY(-1px);
}
.x4-card--cyan { --x4-accent-color: var(--x4-cyan); }
.x4-card--amber { --x4-accent-color: var(--x4-amber); }
.x4-card--green { --x4-accent-color: var(--x4-green); }
.x4-card__icon {
  color: var(--x4-accent-color, var(--x4-cyan));
  font-size: 12px;
}
.x4-card__label {
  font-family: var(--x4-font-mono);
  font-size: 11px;
  color: var(--x4-text-dim);
  letter-spacing: 0.8px;
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 6px;
}
.x4-card__trend.up { color: var(--x4-green); }
.x4-card__trend.down { color: var(--x4-red); }
.x4-card__value {
  font-family: var(--x4-font-mono);
  font-size: 26px;
  font-weight: 700;
  line-height: 1;
  margin-bottom: 4px;
}
.x4-pulse-text { color: var(--x4-cyan); }
.x4-card__sub {
  font-size: 12px;
  color: var(--x4-text-dim);
  padding-bottom: 6px;
  border-bottom: 1px solid var(--x4-line);
  margin-bottom: 6px;
}
.x4-card__foot {
  font-family: var(--x4-font-mono);
  font-size: 11px;
  color: var(--x4-text-dim);
}

/* Sections */
.x4-section__head {
  display: flex;
  align-items: baseline;
  gap: 10px;
  margin-bottom: 8px;
}
.x4-section__head h2 {
  font-size: 14px;
  font-weight: 700;
  margin: 0;
}
.x4-count {
  font-family: var(--x4-font-mono);
  font-size: 11px;
  background: var(--x4-panel-2);
  border: 1px solid var(--x4-line);
  color: var(--x4-cyan);
  padding: 1px 7px;
  border-radius: 10px;
}

/* Empty state */
.x4-empty {
  background: var(--x4-panel);
  border: 1px solid var(--x4-line);
  border-radius: 6px;
  padding: 28px 16px;
  text-align: center;
}
.x4-empty__spinner {
  width: 24px; height: 24px;
  margin: 0 auto 12px;
  border-radius: 50%;
  border: 2px solid var(--x4-line);
  border-top-color: var(--x4-cyan);
  animation: x4-spin 0.9s linear infinite;
}
@keyframes x4-spin { to { transform: rotate(360deg); } }
.x4-empty__title { font-weight: 600; margin-bottom: 4px; }
.x4-empty__sub { font-size: 13px; color: var(--x4-text-dim); }

/* Active signal cards */
.x4-signals {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
  gap: 10px;
}
.x4-signal {
  background: var(--x4-panel);
  border: 1px solid var(--x4-line);
  border-left: 3px solid var(--x4-cyan);
  border-radius: 6px;
  padding: 12px 14px;
}
.x4-signal__top {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
}
.x4-signal__pair {
  font-weight: 700;
  font-family: var(--x4-font-mono);
  font-size: 13px;
}
.x4-dir {
  font-family: var(--x4-font-mono);
  font-size: 9px;
  font-weight: 700;
  padding: 1px 5px;
  border-radius: 3px;
  letter-spacing: 0.5px;
}
.x4-dir.long { background: rgba(51,209,122,0.14); color: var(--x4-green); }
.x4-dir.short { background: rgba(255,92,92,0.14); color: var(--x4-red); }
.x4-tier {
  font-size: 9px;
  font-family: var(--x4-font-mono);
  padding: 1px 5px;
  border-radius: 3px;
  border: 1px solid var(--x4-line);
  color: var(--x4-text-dim);
}
.x4-tier--strong { color: var(--x4-amber); border-color: rgba(255,176,32,0.4); }
.x4-signal__time { margin-left: auto; font-size: 10px; }
.x4-signal__progress {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 4px;
}
.x4-signal__progress-track {
  flex: 1;
  height: 4px;
  border-radius: 999px;
  background: rgba(50,63,84,0.4);
  overflow: hidden;
}
.x4-signal__progress-fill {
  height: 100%;
  border-radius: 999px;
  transition: width 0.4s ease;
}
.x4-signal__progress-label {
  font-family: var(--x4-font-mono);
  font-size: 9px;
  color: var(--x4-text-dim);
  white-space: nowrap;
}
.x4-signal__levels {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  margin: 10px 0 12px;
}
.x4-level {
  min-width: 0;
  padding: 7px 8px;
  border: 1px solid rgba(42, 52, 68, 0.75);
  border-radius: 8px;
  background: linear-gradient(180deg, rgba(12, 18, 28, 0.92), rgba(7, 11, 18, 0.72));
}
.x4-level--sl {
  border-color: rgba(255, 92, 92, 0.34);
  background: linear-gradient(180deg, rgba(255, 92, 92, 0.10), rgba(7, 11, 18, 0.72));
}
.x4-level--sl .x4-level__label,
.x4-level--sl .x4-level__value {
  color: var(--x4-red);
}
.x4-level--tp {
  border-color: rgba(51, 209, 122, 0.30);
  background: linear-gradient(180deg, rgba(51, 209, 122, 0.09), rgba(7, 11, 18, 0.72));
}
.x4-level--tp .x4-level__label,
.x4-level--tp .x4-level__value {
  color: var(--x4-green);
}
.x4-level__label {
  display: block;
  font-size: 8px;
  color: var(--x4-text-dim);
  letter-spacing: 0.7px;
  margin-bottom: 3px;
}
.x4-level__value {
  display: block;
  font-family: var(--x4-font-mono);
  font-size: 12px;
  font-weight: 600;
  min-width: 0;
}
.x4-level__row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  min-width: 0;
}
.x4-level__copy {
  width: 18px;
  height: 18px;
  flex: 0 0 18px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 4px;
  border: 1px solid var(--x4-line);
  background: rgba(8, 9, 11, 0.55);
  color: var(--x4-text-dim);
  font-size: 9px;
  cursor: pointer;
  transition: border-color 0.15s ease, color 0.15s ease, background 0.15s ease;
}
.x4-signal__status {
  font-family: var(--x4-font-mono);
  font-size: 11px;
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  width: fit-content;
  margin-top: 8px;
  padding: 5px 9px;
  border-radius: 999px;
  border: 1px solid transparent;
  letter-spacing: 0.02em;
}
.x4-signal__status--profit { color: var(--x4-green); }
.x4-signal__status--loss { color: var(--x4-red); }
.x4-signal__status--pending {
  color: #5eead4;
  background: rgba(20,184,166,0.10);
  border-color: rgba(20,184,166,0.26);
  box-shadow: 0 0 20px rgba(20,184,166,0.06);
}
.x4-signal__status--pending::before {
  content: "";
  width: 7px;
  height: 7px;
  border-radius: 999px;
  background: #2dd4bf;
  box-shadow: 0 0 12px rgba(45,212,191,0.9);
}
.x4-signal__manual {
  display: grid;
  gap: 6px;
  margin-top: 10px;
  padding-top: 10px;
  border-top: 1px solid rgba(255,255,255,0.07);
}
.x4-clear-signals {
  align-self: flex-end;
  border: 1px solid rgba(255,92,92,0.45);
  border-radius: 6px;
  background: rgba(255,92,92,0.12);
  color: var(--x4-red);
  cursor: pointer;
  font-family: var(--x4-font-mono);
  font-size: 11px;
  font-weight: 800;
  padding: 9px 12px;
}
.x4-clear-signals:disabled { opacity: 0.6; cursor: wait; }
.x4-signal__manual-title {
  color: var(--x4-text-dim);
  font-family: var(--x4-font-mono);
  font-size: 9px;
  font-weight: 700;
  letter-spacing: 0.12em;
}
.x4-signal__manual-button {
  min-height: 36px;
  border: 1px solid rgba(79,209,232,0.35);
  border-radius: 6px;
  background: rgba(79,209,232,0.12);
  color: var(--x4-cyan);
  cursor: pointer;
  font-family: var(--x4-font-mono);
  font-size: 11px;
  font-weight: 800;
  letter-spacing: 0.08em;
}
.x4-signal__manual-button--sl {
  border-color: rgba(255,92,92,0.42);
  background: rgba(255,92,92,0.12);
  color: var(--x4-red);
}
.x4-signal__manual-button--telegram {
  border-color: rgba(79,209,232,0.62);
  background: rgba(79,209,232,0.18);
  color: var(--x4-cyan);
}
.x4-signal__manual-button--be {
  border-color: rgba(94,234,212,0.55);
  background: rgba(94,234,212,0.12);
  color: #5eead4;
}
.x4-signal__manual-button--cancel {
  border-color: rgba(255,92,92,0.55);
  background: rgba(255,92,92,0.08);
  color: #ff8585;
}
.x4-signal__manual-button.is-next {
  border-color: rgba(255,176,32,0.62);
  background: rgba(255,176,32,0.18);
  color: var(--x4-amber);
  box-shadow: 0 0 14px rgba(255,176,32,0.10);
}
.x4-signal__manual-button:disabled {
  cursor: not-allowed;
  opacity: 0.35;
}
.x4-signal__manual-error {
  color: var(--x4-red);
  font-size: 10px;
}

/* Signal news */
.x4-signal__news {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: 10px;
  padding: 7px 10px;
  background: rgba(79, 209, 232, 0.06);
  border: 1px solid rgba(79, 209, 232, 0.18);
  border-radius: 6px;
  font-size: 11px;
}
.x4-signal__news--compact {
  grid-column: 1 / -1;
  margin-top: 0;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.x4-level--sl .x4-level__label,
.x4-level--sl .x4-level__value {
  color: var(--x4-red);
}
.x4-level--tp .x4-level__label,
.x4-level--tp .x4-level__value {
  color: var(--x4-green);
}
.x4-signal__confidence {
  grid-column: 1 / -1;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 3px;
  padding-top: 10px;
  margin-top: 2px;
  border-top: 1px solid rgba(255,255,255,0.06);
}
.x4-signal__confidence-label {
  color: var(--x4-text-dim);
  font-size: 9px;
  letter-spacing: 0.12em;
  font-weight: 700;
}
.x4-signal__confidence strong {
  color: var(--x4-amber);
  font-family: var(--x4-font-mono);
  font-size: 14px;
  line-height: 1;
}
.x4-signal__news-impact {
  color: var(--x4-amber);
  background: rgba(255, 176, 32, 0.12);
  border: 1px solid rgba(255, 176, 32, 0.24);
  border-radius: 3px;
  padding: 2px 6px;
  font-family: var(--x4-font-mono);
  font-size: 9px;
  font-weight: 700;
}
.x4-signal__news-impact--high {
  color: var(--x4-red);
  background: rgba(255, 92, 92, 0.14);
  border-color: rgba(255, 92, 92, 0.3);
}
.x4-signal__news-impact--medium {
  color: var(--x4-amber);
  background: rgba(255, 176, 32, 0.14);
  border-color: rgba(255, 176, 32, 0.3);
}
.x4-signal__news-impact--low {
  color: var(--x4-green);
  background: rgba(51, 209, 122, 0.14);
  border-color: rgba(51, 209, 122, 0.3);
}
.x4-signal__news-time {
  color: var(--x4-text-dim);
  font-size: 10px;
}
.x4-signal__news-countdown {
  color: var(--x4-cyan);
  font-family: var(--x4-font-mono);
  font-size: 10px;
  font-weight: 700;
  white-space: nowrap;
}
.x4-signal__news-countdown--danger {
  color: #ffb454;
}
.x4-signal__news-probability {
  color: var(--x4-green);
  font-family: var(--x4-font-mono);
  font-size: 10px;
  font-weight: 700;
}
.x4-signal__news-icon { font-size: 11px; }
.x4-signal__news-event {
  color: var(--x4-text);
  font-weight: 500;
}
.x4-signal__news-lean {
  font-family: var(--x4-font-mono);
  font-size: 9px;
  font-weight: 700;
  padding: 1px 6px;
  border-radius: 3px;
  margin-left: auto;
}
.x4-signal__news-lean--buy {
  background: rgba(51, 209, 122, 0.14);
  color: var(--x4-green);
}
.x4-signal__news-lean--sell {
  background: rgba(255, 92, 92, 0.14);
  color: var(--x4-red);
}
.x4-signal__news-lean--neutral {
  background: var(--x4-panel-2);
  color: var(--x4-text-dim);
}
.x4-signal__news-reason {
  margin-top: 6px;
  font-size: 11px;
  color: var(--x4-text-dim);
  line-height: 1.4;
}

/* Watchlist groups */
.x4-group { margin-bottom: 16px; }
.x4-group__label {
  font-family: var(--x4-font-mono);
  font-size: 11px;
  letter-spacing: 1px;
  color: var(--x4-text-dim);
  margin-bottom: 8px;
  display: flex;
  align-items: center;
  gap: 8px;
}
.x4-group__code {
  background: var(--x4-panel-2);
  border: 1px solid var(--x4-line);
  color: var(--x4-cyan);
  font-size: 10px;
  padding: 1px 5px;
  border-radius: 3px;
}
.x4-rows {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(190px, 1fr));
  gap: 8px;
}
.x4-row {
  display: flex;
  flex-direction: column;
  gap: 4px;
  background: linear-gradient(180deg, var(--x4-panel) 0%, var(--x4-panel-2) 100%);
  border: 1px solid var(--x4-line);
  border-radius: 7px;
  padding: 9px 12px;
  transition: border-color 0.15s ease, transform 0.1s ease;
}
.x4-row:hover { border-color: var(--x4-cyan); transform: translateY(-1px); }
.x4-row__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.x4-row__pair {
  font-weight: 700;
  font-family: var(--x4-font-mono);
  font-size: 12px;
  letter-spacing: 0.3px;
}
.x4-row__bottom {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}
.x4-row__price {
  font-family: var(--x4-font-mono);
  font-size: 13px;
  font-weight: 600;
  color: var(--x4-text);
}
.x4-row__price--bull { color: var(--x4-green); }
.x4-row__price--bear { color: var(--x4-red); }
.x4-row__price--neutral { color: var(--x4-text); }
.x4-row__chg {
  font-family: var(--x4-font-mono);
  font-size: 11px;
  white-space: nowrap;
}
.x4-pill {
  font-family: var(--x4-font-mono);
  font-size: 9px;
  font-weight: 700;
  letter-spacing: 0.5px;
  padding: 2px 7px;
  border-radius: 3px;
  flex-shrink: 0;
}
.x4-pill--bull { background: rgba(51,209,122,0.14); color: var(--x4-green); border: 1px solid rgba(51,209,122,0.3); }
.x4-pill--bear { background: rgba(255,92,92,0.14); color: var(--x4-red); border: 1px solid rgba(255,92,92,0.3); }
.x4-pill--neutral { background: var(--x4-panel-2); color: var(--x4-text-dim); border: 1px solid var(--x4-line); }

/* History table */
.x4-table {
  background: var(--x4-panel);
  border: 1px solid var(--x4-line);
  border-radius: 6px;
  overflow-x: auto;
}
.x4-table__head, .x4-table__row {
  display: grid;
  grid-template-columns: 90px 70px 90px 90px 70px 70px 1fr;
  gap: 8px;
  padding: 10px 16px;
  align-items: center;
  min-width: 640px;
}
.x4-table__head {
  font-family: var(--x4-font-mono);
  font-size: 10px;
  color: var(--x4-text-dim);
  letter-spacing: 0.8px;
  border-bottom: 1px solid var(--x4-line);
}
.x4-table__row {
  font-family: var(--x4-font-mono);
  font-size: 13px;
  border-bottom: 1px solid var(--x4-line);
}
.x4-table__row:last-child { border-bottom: none; }
.x4-published__head, .x4-published__row {
  display: grid;
  grid-template-columns: 90px 70px 90px 90px 90px 110px 1fr;
  gap: 8px;
  padding: 10px 16px;
  align-items: center;
  min-width: 760px;
}
.x4-published__head {
  font-family: var(--x4-font-mono);
  font-size: 10px;
  color: var(--x4-text-dim);
  letter-spacing: 0.8px;
  border-bottom: 1px solid var(--x4-line);
}
.x4-published__row {
  font-family: var(--x4-font-mono);
  font-size: 13px;
  border-bottom: 1px solid var(--x4-line);
}
.x4-published__row:last-child { border-bottom: none; }
.x4-published-empty { padding: 18px 16px; color: var(--x4-text-dim); font-size: 13px; }
.x4-table__pair { font-weight: 700; }
.x4-result {
  font-size: 10px;
  font-weight: 700;
  padding: 2px 6px;
  border-radius: 3px;
  width: fit-content;
}
.x4-result--win { background: rgba(51,209,122,0.14); color: var(--x4-green); }
.x4-result--loss { background: rgba(255,92,92,0.14); color: var(--x4-red); }
.x4-result--breakeven { background: var(--x4-panel-2); color: var(--x4-text-dim); }
.x4-result--invalid { background: rgba(245,158,11,0.14); color: var(--x4-amber); }
.x4-result--cancelled { background: rgba(148,163,184,0.14); color: var(--x4-text-dim); }

/* Footer */
.x4-footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 16px 24px;
  border-top: 1px solid var(--x4-line);
  font-size: 12px;
  flex-wrap: wrap;
  gap: 8px;
}

/* Disclaimer */
.x4-disclaimer {
  padding: 24px;
  border-top: 1px solid var(--x4-line);
  background: var(--x4-panel);
  font-size: 12px;
  line-height: 1.6;
  color: var(--x4-text-dim);
}

.x4-disclaimer p {
  margin: 0 0 12px 0;
}

.x4-disclaimer p strong {
  color: var(--x4-text);
  font-weight: 600;
}

.x4-disclaimer ul {
  margin: 8px 0 16px 20px;
  padding: 0;
}

.x4-disclaimer li {
  margin-bottom: 6px;
}
.x4-node-dot {
  display: inline-block;
  width: 6px; height: 6px;
  border-radius: 50%;
  background: var(--x4-green);
  margin: 0 4px;
}

@media (max-width: 640px) {
  .x4-signals { grid-template-columns: 1fr; }
  .x4-signal__levels { grid-template-columns: repeat(2, 1fr); }
}
`;
