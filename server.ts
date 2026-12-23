import 'dotenv/config';
import express from "express";
import {
  publishBuiltSignal,
  listDrafts,
  saveDraft,
  deleteDraft,
  listAdminSignals,
  calculateConfidence,
  generateReason,
} from "./server/signal-builder.js";
import { predictNewsFromCalendar } from "./server/news-prediction.js";
import { createAnalysisProof, decideScreenshotStrategy, verifyAnalysisProof } from "./server/chart-analyzer-strategy.js";
import { signalOrderType, signalPlanStatus } from "./src/lib/signalOrderType.js";
import { CHART_READER_PROMPT, CHART_READER_RESPONSE_SCHEMA, parseChartReaderResponse } from "./server/chart-analyzer-reader.js";
import multer from "multer";
import path from "path";
import fs from "fs";
import { createServer as createViteServer } from "vite";
import { startScanner, scannerState, latestMarketState, rejectionStats } from "./server/scanner.js";
import { startSessionMessaging, sendSessionUpdate } from "./server/sessionMessaging.js";
import { supabase } from './server/supabase.js';
import { formatFreeTpHitMessage, sendTelegramMessage, sendTelegramOutcomeToVipAndFree, sendTelegramToVipAndFree } from './server/telegram.js';

import {
  CHART_ANALYZER_AUTH_MESSAGE,
  CHART_ANALYZER_DAILY_LIMIT_MESSAGE,
  CHART_ANALYZER_RATE_LIMIT_MESSAGE,
  MAX_CHART_REQUEST_BYTES,
  SlidingWindowRateLimiter,
  KeyedMutex,
  createChartAnalyzerAuthMiddleware,
  getDailyLimitMessage,
  nextUtcMidnightIso,
  parseChartImage,
  utcDateKey,
} from './server/chart-analyzer-security.js';
import { randomUUID } from 'crypto';
import { GoogleGenAI, PartMediaResolutionLevel } from '@google/genai';

const adminAlertCooldown = new Map<string, number>();
let notificationsTableAvailable = true;

function redactChartAnalyzerLog(value: unknown): string {
  return String(value || '')
    .replace(/("?(?:api[_-]?key|access[_-]?token|refresh[_-]?token|password|secret|authorization)"?\s*:\s*")[^"]*(")/gi, '$1[REDACTED]$2')
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED_API_KEY]')
    .replace(/\b(?:sk|sb_secret|ghp|gho|github_pat)_[A-Za-z0-9_-]{12,}\b/gi, '[REDACTED_TOKEN]');
}

// ---- Forex Factory economic calendar (free public feed, no API key) ----
type FFEvent = {
  title: string;
  country: string; // currency code e.g. USD
  date: string;
  time?: string;
  impact: string;  // Low | Medium | High | Holiday
  forecast: string;
  previous: string;
  actual?: string;
};


function parseForexFactoryEventUtc(event: FFEvent): string | null {
  const rawTimestamp = String(event.date || '').trim();
  if (!rawTimestamp) return null;
  const timestamp = Date.parse(rawTimestamp);
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null;
}

function normalizeAnalysisNewsTime(analysis: any): string | null {
  const candidate = String(analysis?.newsTime || analysis?.news_time || '').trim();
  if (!candidate) return null;
  const parsed = new Date(candidate);
  if (!Number.isFinite(parsed.getTime())) return null;
  return parsed.toISOString();
}

function normalizeCalendarTitle(value: unknown): string {
  return String(value || '')
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function calendarDateKey(date: Date, timeZone?: string): string {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timeZone || 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);
  } catch {
    parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);
  }
  const part = (type: string) => parts.find((item) => item.type === type)?.value || '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

function pairCurrencies(pair: string): string[] {
  const normalized = String(pair || '').toUpperCase().replace(/[^A-Z]/g, '');
  if (normalized.includes('XAU') || normalized.includes('XAG') || normalized.includes('GOLD') || normalized.includes('SILVER')) return ['USD'];
  const code = normalized.slice(0, 6);
  return code.length === 6 ? [code.slice(0, 3), code.slice(3, 6)] : [];
}

function getUpcomingHighImpactEvents(events: FFEvent[], currencies: string[], timeZone?: string): Array<{ event: FFEvent; timestamp: string }> {
  const now = Date.now();
  const today = calendarDateKey(new Date(now), timeZone);
  const relevantCurrencies = new Set(currencies.map((currency) => currency.toUpperCase()));
  return events
    .map((event) => ({ event, timestamp: parseForexFactoryEventUtc(event) }))
    .filter(({ event, timestamp }) => {
      if ((event.impact || '').toLowerCase() !== 'high' || !timestamp) return false;
      const eventDate = new Date(timestamp);
      if (eventDate.getTime() <= now || calendarDateKey(eventDate, timeZone) !== today) return false;
      return relevantCurrencies.has(String(event.country || '').toUpperCase());
    })
    .sort((a, b) => new Date(a.timestamp!).getTime() - new Date(b.timestamp!).getTime())
    .map(({ event, timestamp }) => ({ event, timestamp: timestamp! }));
}

function matchCalendarEvent(events: FFEvent[], title: string, currencies: string[], timeZone?: string): string | null {
  const normalizedTitle = normalizeCalendarTitle(String(title || '').split('·')[0]);
  if (!normalizedTitle) return null;
  return getUpcomingHighImpactEvents(events, currencies, timeZone)
    .find(({ event }) => normalizeCalendarTitle(event.title) === normalizedTitle)?.timestamp || null;
}
let ffCache: { at: number; events: FFEvent[] } | null = null;
const FF_CACHE_MS = 15 * 60 * 1000; // 15 minutes

async function getEconomicCalendar(): Promise<FFEvent[]> {
  if (ffCache && Date.now() - ffCache.at < FF_CACHE_MS) {
    console.log('[calendar] cache hit', {
      ageSeconds: Math.floor((Date.now() - ffCache.at) / 1000),
      events: ffCache.events.length,
    });
    return ffCache.events;
  }
  try {
    const resp = await fetch('https://nfs.faireconomy.media/ff_calendar_thisweek.json', {
      headers: { 'User-Agent': 'Mozilla/5.0 (4xLifeAI Chart Analyzer)' },
    });
    if (!resp.ok) throw new Error(`FF feed ${resp.status}`);
    const data = (await resp.json()) as FFEvent[];
    ffCache = { at: Date.now(), events: Array.isArray(data) ? data : [] };
    console.log('[calendar] fetched live feed', {
      fetchedAtUtc: new Date(ffCache.at).toISOString(),
      events: ffCache.events.length,
    });
    return ffCache.events;
  } catch (e) {
    console.error('[calendar] fetch failed:', (e as any)?.message || e);
    return ffCache?.events || [];
  }
}

function isEconomicCalendarAvailable(): boolean {
  return Boolean(ffCache && Date.now() - ffCache.at <= FF_CACHE_MS * 2);
}

// Build a compact, high-impact-only calendar string for the analysis engine.
// We include the currency so Gemini can match it to the detected pair.
// Times are shown in the viewer's local timezone when provided (like Forex Factory).
function buildCalendarPromptBlock(events: FFEvent[], timeZone?: string): string {
  const now = Date.now();
  const today = calendarDateKey(new Date(now), timeZone);
  const highImpact = events.filter((event) => {
    if ((event.impact || '').toLowerCase() !== 'high') return false;
    const timestamp = parseForexFactoryEventUtc(event);
    if (!timestamp) return false;
    const eventDate = new Date(timestamp);
    return eventDate.getTime() > now && calendarDateKey(eventDate, timeZone) === today;
  });
  if (highImpact.length === 0) return 'NONE (no upcoming high-impact events for today).';
  return highImpact
    .sort((a, b) => Date.parse(a.date) - Date.parse(b.date))
    .slice(0, 20)
    .map((event) => {
      const timestamp = parseForexFactoryEventUtc(event);
      const date = timestamp ? new Date(timestamp) : new Date(NaN);
      let when: string;
      if (isNaN(date.getTime())) when = event.date;
      else if (timeZone) {
        try {
          when = date.toLocaleString('en-US', { timeZone, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' (user local time)';
        } catch {
          when = date.toUTCString().replace(':00 GMT', ' GMT') + ' (GMT)';
        }
      } else {
        when = date.toUTCString().replace(':00 GMT', ' GMT') + ' (GMT)';
      }
      const actual = event.actual && event.actual !== '' ? event.actual : 'PENDING';
      return `- ${when} | ${event.country} | ${event.title} | forecast: ${event.forecast || 'n/a'} | previous: ${event.previous || 'n/a'} | actual: ${actual}`;
    })
    .join('\n');
}

function escapeTelegramHtml(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function shouldSendAdminAlert(key: string, cooldownMs = 60000) {
  const now = Date.now();
  const lastSent = adminAlertCooldown.get(key) || 0;
  if (now - lastSent < cooldownMs) return false;
  adminAlertCooldown.set(key, now);
  return true;
}

// Notification helper - inserts into Supabase notifications table
async function sendNotification(userEmail: string, title: string, message: string, type: string = 'info') {
  if (!supabase || !notificationsTableAvailable) return;
  let userId: string | null = null;
  try {
    const { data: authUsers } = await supabase.auth.admin.listUsers({ page: 1, perPage: 1000 });
    const authUserList = ((authUsers as any)?.users || []) as Array<{ id: string; email?: string | null }>;
    const targetUser = authUserList.find(user => (user.email || '').toLowerCase() === userEmail.toLowerCase());
    userId = targetUser?.id || null;
  } catch (error: any) {
    console.error('Notification user lookup error:', error?.message || error);
  }

  const { error } = await supabase.from('notifications').insert([{
    user_id: userId,
    email: userEmail,
    title,
    message,
    type,
    is_read: false,
    created_at: new Date().toISOString()
  }]);
  if (error) {
    if (error.message.includes("Could not find the table 'public.notifications'")) {
      notificationsTableAvailable = false;
      console.warn('Notifications table missing; web notifications disabled until table is created.');
      return;
    }
    console.error('Notification insert error:', error.message);
  }
}

async function sendAdminWebNotification(title: string, message: string, type: string = 'system_alert') {
  if (!supabase || !notificationsTableAvailable) return;

  const { data: admins, error } = await supabase
    .from('users')
    .select('email')
    .eq('role', 'ADMIN');

  if (error || !admins?.length) {
    console.error('[ADMIN NOTIFY] Failed to load admins:', error?.message || 'No admins found');
    return;
  }

  const { data: authUsers } = await supabase.auth.admin.listUsers({ page: 1, perPage: 1000 });
  const rows = admins
    .map((admin: any) => {
      const authUserList = ((authUsers as any)?.users || []) as Array<{ id: string; email?: string | null }>;
      const authUser = authUserList.find(user => (user.email || '').toLowerCase() === String(admin.email || '').toLowerCase());
      if (!authUser?.id) return null;
      return {
        user_id: authUser.id,
        email: admin.email,
        title,
        message,
        type,
        is_read: false,
        created_at: new Date().toISOString()
      };
    })
    .filter(Boolean);

  if (!rows.length) return;

  const { error: insertError } = await supabase.from('notifications').insert(rows);
  if (insertError) {
    if (insertError.message.includes("Could not find the table 'public.notifications'")) {
      notificationsTableAvailable = false;
      console.warn('[ADMIN NOTIFY] Notifications table missing; web notifications disabled until table is created.');
      return;
    }
    console.error('[ADMIN NOTIFY] Web notification insert error:', insertError.message);
  }
}

async function notifyAdmin(title: string, message: string, type: string = 'system_alert', dedupeKey?: string) {
  const key = dedupeKey || `${type}:${title}:${message.slice(0, 80)}`;
  if (!shouldSendAdminAlert(key)) return;

  await Promise.allSettled([
    sendTelegramMessage(`<b>${escapeTelegramHtml(title)}</b>\n${escapeTelegramHtml(message)}`),
    sendAdminWebNotification(title, message, type)
  ]);
}

type CanonicalPlan = 'FREE' | 'PRO';

function canonicalPlan(value: unknown): CanonicalPlan {
  const normalized = String(value || '').trim().toUpperCase();
  return normalized === 'PRO' || normalized === 'PREMIUM' || normalized === 'ELITE' || normalized === 'PAID'
    ? 'PRO'
    : 'FREE';
}

function getCanonicalPlan(record: any): CanonicalPlan {
  if (
    canonicalPlan(record?.plan) === 'PRO' ||
    canonicalPlan(record?.plan_status) === 'PRO' ||
    Number(record?.credits || 0) > 0
  ) {
    return 'PRO';
  }
  return 'FREE';
}

async function getUserSubscription(email: string) {
  if (!supabase) return { record: null, error: new Error('Supabase is not configured') };

  let result: any = await supabase
    .from('users')
    .select('plan, plan_status, credits')
    .ilike('email', email.trim());

  if (result.error && result.error.message.toLowerCase().includes('plan_status')) {
    result = await supabase
      .from('users')
      .select('plan, credits')
      .ilike('email', email.trim());
  }

  if (result.error && result.error.message.toLowerCase().includes('plan')) {
    result = await supabase
      .from('users')
      .select('plan_status, credits')
      .ilike('email', email.trim());
  }

  const records = result.data || [];
  const record = records.reduce((best: any, candidate: any) => {
    if (!best) return candidate;
    const bestScore = getCanonicalPlan(best) === 'PRO' ? 1 : 0;
    const candidateScore = getCanonicalPlan(candidate) === 'PRO' ? 1 : 0;
    if (candidateScore !== bestScore) return candidateScore > bestScore ? candidate : best;
    return Number(candidate?.credits || 0) > Number(best?.credits || 0) ? candidate : best;
  }, null);

  return { record, error: result.error };
}

async function updateUserSubscription(email: string, plan: CanonicalPlan, credits?: number) {
  if (!supabase) return new Error('Supabase is not configured');

  const payload: Record<string, unknown> = {
    plan,
    plan_status: plan
  };
  if (credits !== undefined) payload.credits = credits;

  let result = await supabase
    .from('users')
    .update(payload)
    .ilike('email', email.trim());

  if (result.error && result.error.message.toLowerCase().includes('plan_status')) {
    const fallbackPayload = { plan, ...(credits !== undefined ? { credits } : {}) };
    result = await supabase
      .from('users')
      .update(fallbackPayload)
      .ilike('email', email.trim());
  } else if (result.error && result.error.message.toLowerCase().includes('plan')) {
    const fallbackPayload = { plan_status: plan, ...(credits !== undefined ? { credits } : {}) };
    result = await supabase
      .from('users')
      .update(fallbackPayload)
      .ilike('email', email.trim());
  }

  return result.error;
}

function getPrompts() {
  try {
    const data = fs.readFileSync(path.join(process.cwd(), 'prompts.json'), 'utf8');
    return JSON.parse(data);
  } catch (e) {
    return {
      coach_system_instruction: "You are the 4xLifeAI Coach, an expert in Smart Money Concepts (SMC) and quantitative trading. You help users with risk management, position sizing, understanding market structure (BOS, CHoCH, Order Blocks, Liquidity Sweeps), and trading psychology. Keep responses concise, professional, and directly actionable. Avoid long generic paragraphs.",
      signal_explainer_prompt: "You are an expert forex trader. Explain this signal to a user in plain English:\nPair: ${signal.pair}\nDirection: ${signal.direction}\nConfidence Score: ${signal.aiConfidence}%\nStatus: ${signal.tier}\nMarket Regime: ${signal.diagnostics?.confidenceBreakdown?.regime === 5 ? 'Trending (Clean)' : 'Chop / Mixed'}\nWhy this triggered:\n- ATR, VWAP, EMA alignments were matched\n- Pullback and stochastic were confirmed\n- Stop Loss is well placed\n\nGive a short, punchy 2-3 sentence explanation of why this trade looks good and what market structure we are following. No fluffy intros. Keep it to the point."
    };
  }
}

function savePrompts(prompts: any) {
  fs.writeFileSync(path.join(process.cwd(), 'prompts.json'), JSON.stringify(prompts, null, 2), 'utf8');
}

function getLimits() {
  try {
    const data = fs.readFileSync(path.join(process.cwd(), 'limits.json'), 'utf8');
    const parsed = JSON.parse(data);
    return {
      freeDaily: Math.max(1, Number(parsed.freeDaily) || 4),
      proDaily: Math.max(1, Number(parsed.proDaily) || 30),
    };
  } catch (e) {
    return { freeDaily: 4, proDaily: 30 };
  }
}

function saveLimits(limits: { freeDaily: number; proDaily: number }) {
  fs.writeFileSync(path.join(process.cwd(), 'limits.json'), JSON.stringify(limits, null, 2), 'utf8');
}

async function ensureAdminUser() {
  if (!supabase) {
    console.warn('[AUTH] Admin bootstrap skipped: Supabase client is not configured.');
    return;
  }

  const adminEmail = (process.env.AUTH_ADMIN_EMAIL || '').trim();
  const adminPassword = (process.env.AUTH_ADMIN_PASSWORD || '').trim();

  if (!adminEmail || !adminPassword) {
    console.warn('[AUTH] Admin bootstrap skipped: AUTH_ADMIN_EMAIL or AUTH_ADMIN_PASSWORD is missing.');
    return;
  }

  const { data: userList, error: listError } = await supabase.auth.admin.listUsers({ page: 1, perPage: 1000 });
  if (listError) {
    console.error('[AUTH] Failed to read Supabase auth users:', listError.message);
    return;
  }

  const users = ((userList as any)?.users || []) as Array<{
    id: string;
    email?: string | null;
    user_metadata?: Record<string, any>;
  }>;
  const existingUser = users.find(user => (user.email || '').toLowerCase() === adminEmail.toLowerCase());
  let adminUserId = existingUser?.id || null;

  if (!existingUser) {
    const { data, error } = await supabase.auth.admin.createUser({
      email: adminEmail,
      password: adminPassword,
      email_confirm: true,
      user_metadata: {
        full_name: 'Admin',
        role: 'admin'
      }
    });

    if (error || !data.user) {
      console.error('[AUTH] Failed to auto-create admin user:', error?.message || 'Unknown error');
      return;
    }

    adminUserId = data.user.id;
    console.log(`[AUTH] Admin user auto-created in Supabase users table: ${adminEmail}`);
  } else {
    const { error } = await supabase.auth.admin.updateUserById(existingUser.id, {
      email: adminEmail,
      password: adminPassword,
      email_confirm: true,
      user_metadata: {
        ...(existingUser.user_metadata || {}),
        full_name: existingUser.user_metadata?.full_name || 'Admin',
        role: 'admin'
      }
    });

    if (error) {
      console.error('[AUTH] Failed to sync admin password:', error.message);
      return;
    }

    console.log(`[AUTH] Admin user password synchronized in Supabase users table: ${adminEmail}`);
  }

  if (!adminUserId) {
    return;
  }

  console.log(`[AUTH] Admin role confirmed via user_metadata: ${adminEmail}`);
}

process.on('uncaughtException', (err) => {
  if (!err?.message?.includes('terminated')) {
    console.error('Uncaught Exception:', err);
    notifyAdmin('Server Exception', err?.message || String(err), 'server_error', `uncaught:${err?.message || String(err)}`)
      .catch(error => console.error('[ADMIN NOTIFY] Uncaught exception alert failed:', error?.message || error));
  }
});

process.on('unhandledRejection', (reason, promise) => {
  const err = reason as any;
  if (!err?.message?.includes('terminated')) {
    console.error('Unhandled Rejection at:', promise, 'reason:', reason);
    notifyAdmin('Unhandled Server Rejection', err?.message || String(reason), 'server_error', `unhandled:${err?.message || String(reason)}`)
      .catch(error => console.error('[ADMIN NOTIFY] Unhandled rejection alert failed:', error?.message || error));
  }
});

async function startServer() {
  const app = express();
  const PORT = process.env.PORT || 3000;

  // Initialize the internal analysis provider
  const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

  await ensureAdminUser();

  // Start the background scanner
  await startScanner();

  // Start session-based motivational messaging (every 4-6 hours during trading sessions)
  startSessionMessaging();

  app.disable('x-powered-by');

  // Security headers (browser protections; improves securityheaders.com grade)
  app.use((req, res, next) => {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
    res.setHeader('Content-Security-Policy', "default-src 'self' https: wss: data: blob: 'unsafe-inline'");
    next();
  });

  app.set('trust proxy', 1);
  const defaultJsonParser = express.json({ limit: '10mb' });
  app.use((req, res, next) => {
    if (req.method === 'POST' && req.path === '/api/chart-analyzer') return next();
    return defaultJsonParser(req, res, next);
  });
  app.use((req, res, next) => {
    res.on('finish', () => {
      if (req.path.startsWith('/api/') && res.statusCode >= 500) {
        console.error(`[API ERROR] ${req.method} ${req.path} returned ${res.statusCode}`);
      }
    });
    next();
  });

  app.get("/api/health", (req, res) => {
    res.status(200).json({
      status: "ok",
      uptime: process.uptime(),
      timestamp: new Date().toISOString(),
      scanner: {
        status: "signal-generation-disabled",
        isRunning: false,
        lastScanTime: scannerState.stats.lastScanTime ? new Date(scannerState.stats.lastScanTime).toISOString() : null,
        scansLastHour: scannerState.stats.scanCycles,
        activeSignals: scannerState.signals.length,
        isDegraded: scannerState.stats.isDegraded
      }
    });
  });

  // TEST ENDPOINT: Send a session message immediately (for testing)
  app.get("/api/test-session-message", async (req, res) => {
    try {
      console.log("🧪 [TEST] Manual session message trigger");
      await sendSessionUpdate();
      res.json({ 
        success: true, 
        message: "Session update sent to Telegram. Check your channel!" 
      });
    } catch (error: any) {
      console.error("Test session message failed:", error);
      res.status(500).json({ 
        success: false, 
        error: error?.message || "Failed to send test message" 
      });
    }
  });

  // DIAGNOSTIC ENDPOINT: Show why engine is/isn't firing signals
  app.get("/api/debug/signal-engine", async (req, res) => {
    const state = {
      timestamp: new Date().toISOString(),
      scanner: {
        isRunning: scannerState.stats.lastScanTime ? Date.now() - scannerState.stats.lastScanTime < 30000 : false,
        lastScanTime: scannerState.stats.lastScanTime ? new Date(scannerState.stats.lastScanTime).toISOString() : null,
        scanCycles: scannerState.stats.scanCycles,
      },
      signals: {
        active: scannerState.signals.filter(s => s.tier !== 'Reject').length,
        rejected: scannerState.signals.filter(s => s.tier === 'Reject').length,
        total: scannerState.signals.length,
      },
      pairs: {
        configured: scannerState.pairStatuses.map(p => ({
          pair: p.pair,
          lastUpdate: p.lastScanTime || null,
          status: p.status,
        })),
      },
      recentSignals: scannerState.signals.slice(0, 5).map(s => ({
        pair: s.pair,
        direction: s.direction,
        tier: s.tier,
        status: s.status,
        timestamp: s.timestamp,
        confidence: s.aiConfidence,
      })),
    };

    res.json(state);
  });

  app.post("/api/admin/notify-signup", async (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const fullName = String(req.body?.fullName || 'New user').trim();

    if (!email) return res.status(400).json({ error: "Email is required" });

    await notifyAdmin(
      'New User Signup',
      `${fullName} signed up.\nEmail: ${email}`,
      'user_signup',
      `signup:${email}`
    );

    res.json({ success: true });
  });

  // API Routes
  // Real-time Event Stream (SSE) for zero-database overhead memory state
  app.get("/api/stream", (req, res) => {
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders();

    const sendState = () => {
      res.write(`data: ${JSON.stringify({
        stats: scannerState.stats,
        pairStatuses: scannerState.pairStatuses,
        marketStates: Array.from(latestMarketState.values()).map(ms => {
          const st = scannerState.pairStatuses.find(p => p.pair === ms.pair);
          return { ...ms, status: st ? st.status : 'success' };
        }),
        rejectionStats,
        confidenceHistory: scannerState.confidenceHistory
      })}\n\n`);
    };

    // Send initial immediately
    sendState();

    // Send updates every second. (In memory, no DB cost)
    const intervalId = setInterval(sendState, 1000);

    req.on("close", () => {
      clearInterval(intervalId);
    });
  });

  app.get("/api/state", async (req, res) => {
    let recentSignals: any[] = [];
    let activeSignalsCount = 0;
    let signalsTodayCount = 0;
    const scannerSummary = {
      isRunning: false,
      lastScanTime: null as string | null,
      scansLastHour: 0,
      activeSignals: 0,
      isDegraded: false
    };

    if (supabase) {
      const { data } = await supabase
        .from('signals')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(20);
      
      if (data) {
        recentSignals = data.map((d: any) => ({
        ...d,
      newsEvent: d.news_event || d.newsEvent,
      newsPrediction: d.news_prediction || d.newsPrediction,
      newsProbability: d.news_probability || d.newsProbability,
      newsReason: d.news_reason || d.newsReason,
          entry: d.entry_price,
          timestamp: d.created_at,
          aiConfidence: (d.confidence || 0) * 10,
          score: d.score || ((d.confidence || 0) * 10),
        }));
      }

      // Fetch authentic counts from Supabase database to avoid 20-item local limitation mismatch
      const { count: activeCount } = await supabase
        .from('signals')
        .select('*', { count: 'exact', head: true })
        .eq('is_active', true)
        .in('status', ['LIVE', 'TP1_HIT', 'TP2_HIT']);
      if (activeCount !== null) activeSignalsCount = activeCount;

      const startOfDay = new Date();
      startOfDay.setHours(0, 0, 0, 0);

      const { count: todayCount } = await supabase
        .from('signals')
        .select('*', { count: 'exact', head: true })
        .gte('created_at', startOfDay.toISOString())
        .neq('status', 'REJECTED_BY_ADMIN');
      if (todayCount !== null) signalsTodayCount = todayCount;

      const { data: activeOpps } = await supabase
        .from('active_opportunities')
        .select('*');
      
      if (activeOpps) {
         scannerState.activeOpportunities = activeOpps;
      }

    } else {
      recentSignals = scannerState.signals.slice(0, 20);
      const validMem = scannerState.signals.filter(s => s.tier !== 'Reject');
      activeSignalsCount = validMem.filter(s => s.status === 'ACTIVE').length;
      signalsTodayCount = validMem.filter(s => new Date(s.timestamp).toDateString() === new Date().toDateString()).length;
    }

    const lastScanAge = scannerState.stats.lastScanTime ? Date.now() - scannerState.stats.lastScanTime : -1;
    scannerSummary.isRunning = lastScanAge >= 0 && lastScanAge < 30000;
    scannerSummary.lastScanTime = scannerState.stats.lastScanTime ? new Date(scannerState.stats.lastScanTime).toISOString() : null;
    scannerSummary.scansLastHour = scannerState.stats.scanCycles;
    scannerSummary.activeSignals = scannerState.signals.length;
    scannerSummary.isDegraded = scannerState.stats.isDegraded;

    res.json({
        scanner: scannerSummary,
        opportunities: scannerState.activeOpportunities || [],
        stats: scannerState.stats,
        pairStatuses: scannerState.pairStatuses,
        latestSignal: recentSignals.find(s => s.status !== 'REJECTED' && s.tier !== 'Reject') || null,
        signals: recentSignals, 
        activeSignalsCount,
        signalsTodayCount,
        activeOpportunities: scannerState.activeOpportunities || [],
        marketStates: Array.from(latestMarketState.values()).map(ms => {
          const st = scannerState.pairStatuses.find(p => p.pair === ms.pair);
          return { ...ms, status: st ? st.status : 'success' };
        }),
        rejectionStats,
        confidenceHistory: scannerState.confidenceHistory
    });
  });

  app.get("/api/signals", async (req, res) => {
    if (supabase) {
      const { data } = await supabase
        .from('signals')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(100);
      if (data) {
        res.json(data.map((d: any) => ({
          ...d,
          sl: d.is_active ? d.sl : d.original_sl ?? d.sl,
          breakeven_at: d.breakeven_at,
          entry: d.entry_price,
          timestamp: d.created_at,
          aiConfidence: (d.confidence || 0) * 10,
          score: d.score || ((d.confidence || 0) * 10),
        })));
        return;
      }
    }
    res.json(scannerState.signals);
  });

  app.get("/api/trades", async (req, res) => {
    let openTrades: any[] = [];
    let closedTrades: any[] = [];
    let allTrades: any[] = [];

    if (supabase) {
      const { data } = await supabase
        .from('signals')
        .select('*')
        .order('created_at', { ascending: false });
        
      if (data) {
        allTrades = data.map((d: any) => ({
           ...d,
           opened_at: d.created_at,
           entry: d.entry_price,
           orderType: signalOrderType(d.direction, d.reason),
           planStatus: signalPlanStatus(d.reason),
        }));
        openTrades = allTrades.filter((t: any) => t.status !== 'PENDING_APPROVAL' && t.is_active);
        closedTrades = allTrades.filter((t: any) => t.status !== 'PENDING_APPROVAL' && !t.is_active && t.result);
      }
    } else {
      // In-memory fallback
      allTrades = scannerState.signals.filter(s => s.tier !== 'Reject');
      openTrades = allTrades.filter(s => ['LIVE', 'TP1_HIT', 'TP2_HIT'].includes(s.status));
      closedTrades = allTrades.filter(s => s.status === 'CLOSED' || s.result === 'LOSS' || s.result === 'WIN' || s.result === 'PARTIAL WIN');
    }

    // Process Stats
    const totalTrades = closedTrades.length;
    let winningTrades = 0;
    let losingTrades = 0;
    let breakevenTrades = 0;

    let tp1Hits = 0;
    let tp2Hits = 0;
    let tp3Hits = 0;
    let slHits = 0;

    let grossPipsWon = 0;
    let grossPipsLost = 0;

    let bestTrade = 0;
    let worstTrade = 0;

    let consecutiveWins = 0;
    let consecutiveLosses = 0;
    let currentWinStreak = 0;
    let currentLossStreak = 0;
    
    // Process chronologically to get streaks right
    const chronoClosed = [...closedTrades].sort((a: any, b: any) => 
        new Date(a.closed_at || a.opened_at || a.timestamp).getTime() - new Date(b.closed_at || b.opened_at || b.timestamp).getTime()
    );

    chronoClosed.forEach((t: any) => {
        const isWin = t.result === 'WIN' || t.result === 'PARTIAL WIN';
        const isLoss = t.result === 'LOSS';
        
        if (isWin) winningTrades++;
        if (isLoss) losingTrades++;
        if (!isWin && !isLoss) breakevenTrades++;

        if (t.tp1_hit_at || t.status === 'TP1 HIT' || t.status === 'TP2 HIT' || t.status === 'TP3 HIT' || t.result === 'PARTIAL WIN' || t.result === 'WIN') tp1Hits++;
        if (t.tp2_hit_at || t.status === 'TP2 HIT' || t.status === 'TP3 HIT' || t.result === 'WIN') tp2Hits++;
        if (t.tp3_hit_at || t.status === 'TP3 HIT' || (t.result === 'WIN' && t.status === 'CLOSED' && !t.tp2_hit_at)) tp3Hits++; // Best guess if exact level hit not saved
        if (t.result === 'LOSS' || (t.status === 'CLOSED' && t.result !== 'WIN' && t.result !== 'PARTIAL WIN' && t.result !== 'BREAKEVEN')) slHits++;

        const pWon = t.pips_won || 0;
        const pLost = t.pips_lost || 0;
        
        grossPipsWon += pWon;
        grossPipsLost += pLost;

        if (pWon > bestTrade) bestTrade = pWon;
        if (pLost > worstTrade) worstTrade = pLost;

        if (isWin) {
            currentWinStreak++;
            currentLossStreak = 0;
            if (currentWinStreak > consecutiveWins) consecutiveWins = currentWinStreak;
        } else if (isLoss) {
            currentLossStreak++;
            currentWinStreak = 0;
            if (currentLossStreak > consecutiveLosses) consecutiveLosses = currentLossStreak;
        }
    });

    const netPips = grossPipsWon - grossPipsLost;
    const winRate = totalTrades > 0 ? (winningTrades / totalTrades) * 100 : 0;
    const lossRate = totalTrades > 0 ? (losingTrades / totalTrades) * 100 : 0;
    
    const profitFactor = grossPipsLost > 0 ? (grossPipsWon / grossPipsLost) : (grossPipsWon > 0 ? 999 : 0);
    
    const averageWin = winningTrades > 0 ? (grossPipsWon / winningTrades) : 0;
    const averageLoss = losingTrades > 0 ? (grossPipsLost / losingTrades) : 0;
    
    const averageRR = averageLoss > 0 ? (averageWin / averageLoss) : (averageWin > 0 ? averageWin : 0);
    
    // Expectancy: (Win Rate * Average Win) - (Loss Rate * Average Loss)
    const expectancy = ((winRate / 100) * averageWin) - ((lossRate / 100) * averageLoss);

    const averageCycleDuration = scannerState.stats.scanCycles > 0 
        ? Math.round(scannerState.stats.totalScanDurationMs / scannerState.stats.scanCycles) 
        : 0;

    res.json({
      openTrades,
      pendingTrades: allTrades.filter((trade: any) => trade.status === 'PENDING_APPROVAL'),
      closedTrades,
      tradeStats: {
        totalTrades,
        winningTrades,
        losingTrades,
        breakevenTrades,
        openTradesCount: openTrades.length,
        closedTradesCount: closedTrades.length,
        tp1Hits,
        tp2Hits,
        tp3Hits,
        slHits,
        grossPipsWon,
        grossPipsLost,
        netPips,
        winRate,
        lossRate,
        profitFactor,
        expectancy,
        averageWin,
        averageLoss,
        averageRR,
        bestTrade,
        worstTrade,
        consecutiveWins,
        consecutiveLosses
      },
      telemetry: {
        telegramPushes: scannerState.stats.telegramPushes,
        duplicateEvents: scannerState.stats.duplicateEvents,
        rateLimitRecoveries: scannerState.stats.rateLimitRecoveries,
        lastSignalTimestamp: scannerState.stats.lastSignalTimestamp,
        lastTradeTimestamp: scannerState.stats.lastTradeTimestamp,
        scannerUptime: Date.now() - scannerState.stats.scannerStartTime,
        averageCycleDuration
      }
    });
  });

  app.get("/api/market-state", (req, res) => {
    res.json({
      states: Array.from(latestMarketState.values())
    });
  });

  const priceCache: { timestamp: number; data: any } = { timestamp: 0, data: [] };
  const PRICE_CACHE_TTL = 5000;

  app.get("/api/prices", async (req, res) => {
    if (priceCache.data.length > 0 && Date.now() - priceCache.timestamp < PRICE_CACHE_TTL) {
      return res.json({ prices: priceCache.data, cached: true });
    }

    try {
      const liveModule: any = await import('./server/live-market-feed.js');
      // Kept in sync with server/scanner.ts APPROVED_PAIRS (9-pair roster:
      // XAUUSD + 5 forex majors + 3 crypto; Oil excluded, Silver/BNB dropped).
      const approved = [
        'XAUUSD',
        'EURUSD', 'GBPUSD', 'USDJPY', 'AUDUSD', 'USDCAD',
        'BTCUSD', 'ETHUSD', 'SOLUSD',
      ];
      const results: any[] = [];
      for (const [index, pair] of approved.entries()) {
        const item = await liveModule.getLatestPrice(pair);
        results.push(item);
        if (index !== approved.length - 1) {
          await new Promise(r => setTimeout(r, 35));
        }
      }

      priceCache.timestamp = Date.now();
      priceCache.data = results;
      res.json({ prices: results, cached: false });
    } catch (error: any) {
      console.error('[API /api/prices] error:', error?.message || error);
      res.status(500).json({ error: 'Failed to fetch prices', message: error?.message || String(error) });
    }
  });

  app.get("/api/config", (req, res) => {
    res.json({
      USDT_TRC20_ADDRESS: process.env.USDT_TRC20_ADDRESS || "TN3zCR5gACd16f7iDJH97GMB7mKRg3opXe",
      USDT_BEP20_ADDRESS: process.env.USDT_BEP20_ADDRESS || "0xa061175dd8cd00a87ae55d29a3fc7c31f8cb476a"
    });
  });

  // Payments API
  const runtimePayments: any[] = [];
  const runtimePayouts: any[] = [];
  const runtimeReferralBalances: Record<string, any> = {};

  const requireAuth = async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const authHeader = req.headers.authorization;
    if (!authHeader) return res.status(401).json({ error: "Missing authorization header" });
    const token = authHeader.replace('Bearer ', '');
    const { data: { user }, error } = await supabase.auth.getUser(token);
    if (error || !user) return res.status(401).json({ error: "Invalid token" });
    
    (req as any).user = user;
    next();
  };

  app.get("/api/auth/admin-status", requireAuth, async (req, res) => {
    if (!supabase) return res.status(500).json({ error: "4x System Error" });

    const user = (req as any).user;
    const email = String(user?.email || '').trim().toLowerCase();
    if (!email) return res.json({ isAdmin: false });

    const { data, error } = await supabase
      .from('users')
      .select('role')
      .ilike('email', email)
      .eq('role', 'ADMIN')
      .limit(1);

    if (error) {
      console.error('[AUTH] Admin status lookup failed:', error.message);
      return res.status(500).json({ error: 'Unable to verify admin status' });
    }

    res.json({ isAdmin: (data || []).some(row => String(row.role || '').toUpperCase() === 'ADMIN') });
  });

  app.get("/api/auth/subscription", requireAuth, async (req, res) => {
    const user = (req as any).user;
    const email = String(user?.email || '').trim();
    if (!email) return res.json({ plan: 'FREE', credits: 0, isPro: false });

    const { record, error } = await getUserSubscription(email);
    if (error) {
      console.error('[AUTH] Subscription lookup failed:', error.message);
      return res.status(500).json({ error: 'Unable to verify subscription' });
    }

    const plan = getCanonicalPlan(record);
    res.json({
      plan,
      credits: Number(record?.credits || 0),
      isPro: plan === 'PRO'
    });
  });

  app.get("/api/today-signals", requireAuth, async (req, res) => {
    try {
      const user = (req as any).user;
      
      // Get user plan and scan limit
      let planStatus = 'FREE';
      let scanLimit: number | null = null;
      if (supabase) {
        const { record: userRecord } = await getUserSubscription(user.email);
        planStatus = getCanonicalPlan(userRecord);
        
        // Fetch scan_limit from plans table
        const { data: planRecord } = await supabase
          .from('plans')
          .select('scan_limit')
          .ilike('name', planStatus === 'FREE' ? 'Free' : planStatus === 'PRO' ? 'Pro' : '%')
          .single();
        scanLimit = planRecord?.scan_limit ?? null;
      }
      
      const isPremium = planStatus === 'PRO';
      
      let signalsList: any[] = [];
      
      if (supabase) {
        // Keep "today" rows AND always include currently active trades
        const startOfTodayUtc = new Date();
        startOfTodayUtc.setUTCHours(0, 0, 0, 0);

        const [{ data: todayData, error: todayError }, { data: activeData, error: activeError }] = await Promise.all([
          supabase
            .from('signals')
            .select('*')
            .gte('created_at', startOfTodayUtc.toISOString())
            .order('created_at', { ascending: false }),
          supabase
            .from('signals')
            .select('*')
            .eq('is_active', true)
            .order('created_at', { ascending: false }),
        ]);

        if (todayError) {
          console.error("Supabase error fetching today signals:", todayError);
        }
        if (activeError) {
          console.error("Supabase error fetching active signals:", activeError);
        }

        const merged = new Map<any, any>();
        for (const row of todayData || []) merged.set(row.id, row);
        for (const row of activeData || []) merged.set(row.id, row);
        signalsList = Array.from(merged.values()).sort(
          (a: any, b: any) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
        );
      }
      
      // In-memory fallback
      if (signalsList.length === 0) {
        const fallbackToday = new Date();
        fallbackToday.setUTCHours(0,0,0,0);
        signalsList = scannerState.signals
          .filter(s => s.tier !== 'Reject' && new Date(s.timestamp).getTime() >= fallbackToday.getTime())
          .reverse();
      }
      
      // Enforce Free plan scan limit only when not explicitly disabled (e.g. dashboard overview)
      let limitInfo = { limited: false, limit: scanLimit, viewed: 0, remaining: null as number | null };
      const noLimit = req.query.noLimit === '1' || req.query.noLimit === 'true';
      
      if (!noLimit && !isPremium && scanLimit !== null && scanLimit > 0 && supabase) {
        const today = new Date().toISOString().split('T')[0];
        
        // Count unique signals viewed today
        const { count, error: countError } = await supabase
          .from('user_signal_views')
          .select('*', { count: 'exact', head: true })
          .eq('user_id', user.id)
          .eq('view_date', today);
        
        if (countError) {
          console.error('Error counting signal views:', countError.message);
        }
        
        const viewed = count || 0;
        const remaining = Math.max(0, scanLimit - viewed);
        limitInfo = { limited: true, limit: scanLimit, viewed, remaining };
        
        // Record views for signals being returned
        const toRecord = signalsList.slice(0, remaining);
        if (toRecord.length > 0) {
          const inserts = toRecord.map((s: any) => ({
            user_id: user.id,
            view_date: today,
            signal_id: s.id,
          }));
          // Insert one by one, ignore duplicates
          for (const insert of inserts) {
           try {
             await supabase.from('user_signal_views').insert([insert]);
           } catch {
           }
          }
        }
        
        // Slice to remaining limit
        signalsList = signalsList.slice(0, remaining);
      }
      
      const mapped = signalsList.map((d: any) => ({
        id: d.id,
        pair: d.pair,
        direction: d.direction,
        orderType: signalOrderType(d.direction, d.reason),
        planStatus: signalPlanStatus(d.reason),
        entry: d.entry_price,
        entry_price: d.entry_price,
        sl: d.is_active ? d.sl : d.original_sl ?? d.sl,
        original_sl: d.original_sl,
        breakeven_at: d.breakeven_at,
        tp1: d.tp1,
        tp2: d.tp2,
        tp3: d.tp3,
        tp4: d.tp4,
        tp5: d.tp5,
        news_event: d.news_event,
        news_impact: d.news_impact,
        news_time: d.news_time,
        news_prediction: d.news_prediction,
        news_probability: d.news_probability,
        news_reason: d.news_reason,
        confidence: d.confidence,
        aiConfidence: (d.confidence || 0) * 10,
        score: d.score || d.confidence,
        status: d.status,
        is_active: d.is_active,
        result: d.result,
        pips_won: d.pips_won,
        pips_lost: d.pips_lost,
        closed_at: d.closed_at,
        created_at: d.created_at,
        timestamp: d.created_at,
        tp1_hit_at: d.tp1_hit_at,
        tp2_hit_at: d.tp2_hit_at,
        tp3_hit_at: d.tp3_hit_at
      }));
      
      res.json({
        signals: mapped,
        limit: limitInfo,
      });
    } catch (e) {
      console.error("Route error:", e);
      res.status(500).json({ error: "Internal Server Error" });
    }
  });

  // Recent closed signals for dashboard history (auth required)
  app.get("/api/recent-closed-signals", requireAuth, async (req, res) => {
    try {
      if (!supabase) return res.json({ signals: [] });
      
      const { data, error } = await supabase
        .from('signals')
        .select('*')
        .eq('is_active', false)
        .order('closed_at', { ascending: false })
        .limit(20);
      
      if (error) {
        console.error("Error fetching recent closed signals:", error.message);
        return res.status(500).json({ error: error.message });
      }
      
      const mapped = (data || []).filter((row: any) => row.status !== 'PENDING_APPROVAL').map((d: any) => ({
        id: d.id,
        pair: d.pair,
        direction: d.direction,
        orderType: signalOrderType(d.direction, d.reason),
        planStatus: signalPlanStatus(d.reason),
        entry: d.entry_price,
        entry_price: d.entry_price,
        sl: d.is_active ? d.sl : d.original_sl ?? d.sl,
        original_sl: d.original_sl,
        breakeven_at: d.breakeven_at,
        tp1: d.tp1,
        tp2: d.tp2,
        tp3: d.tp3,
        tp4: d.tp4,
        tp5: d.tp5,
        confidence: d.confidence,
        aiConfidence: (d.confidence || 0) * 10,
        score: d.score || d.confidence,
        status: d.status,
        is_active: d.is_active,
        result: d.result,
        pips_won: d.pips_won,
        pips_lost: d.pips_lost,
        closed_at: d.closed_at,
        created_at: d.created_at,
        timestamp: d.created_at,
      }));
      
      res.json({ signals: mapped });
    } catch (e) {
      console.error("Route error:", e);
      res.status(500).json({ error: "Internal Server Error" });
    }
  });

  const APPROVED_PAIRS = ['XAUUSD', 'EURUSD', 'GBPUSD', 'USDJPY', 'AUDUSD', 'USDCAD', 'BTCUSD', 'ETHUSD', 'SOLUSD'];

  function num(value: any): number | null {
    const n = Number(value);
    return isFinite(n) ? n : null;
  }

  function normalizePair(value: any): string {
    const normalized = String(value || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    const aliases: Record<string, string> = {
      XAUUSDM: 'XAUUSD',
      GOLD: 'XAUUSD',
      GOLDUSD: 'XAUUSD',
      XAU: 'XAUUSD',
    };
    return aliases[normalized] || normalized;
  }

  async function publishManualSignal(analysis: any, pair: string, userId: string): Promise<{ ok: boolean; error?: string; signal?: any }> {
    if (!supabase) return { ok: false, error: 'Supabase not available' };

    const trade = String(analysis.trade || '').toUpperCase();
    if (analysis.status !== 'PLANNED' || analysis.planStatus !== 'APPROVED') {
      return { ok: false, error: 'Directional bias or candidate is not an approved signal' };
    }
    const entryType = String(analysis.entryType || '').toUpperCase();
    const isLimitPlan = analysis.status === 'PLANNED' && analysis.limitPlanValidated === true
      && ((trade === 'BUY' && entryType === 'BUY LIMIT') || (trade === 'SELL' && entryType === 'SELL LIMIT'));
    if (trade !== 'BUY' && trade !== 'SELL') {
      return { ok: false, error: `Invalid trade direction: ${analysis.trade}` };
    }

    const direction = trade;
    const entry = num(analysis.entry);
    const sl = num(analysis.stopLoss);
    const tp1 = num(analysis.tp1);
    const tp2 = num(analysis.tp2);
    const tp3 = num(analysis.tp3);

    if (entry === null || sl === null || tp1 === null) {
      return { ok: false, error: 'Missing required price levels' };
    }
    if (!analysis.judgeEvidence || typeof analysis.judgeEvidence !== 'object') {
      return { ok: false, error: 'Signal is missing server validation evidence' };
    }
    const validated = decideScreenshotStrategy(analysis.judgeEvidence);
    const confidence = validated.confidence;
    if (!verifyAnalysisProof(analysis.judgeEvidence, userId, analysis.analysisProof)
      || normalizePair(validated.instrument) !== pair) {
      return { ok: false, error: 'Analysis validation expired or does not match this instrument. Analyze the screenshots again.' };
    }
    const sameValidatedPrice = (candidate: unknown, actual: unknown) => {
      const candidatePrice = num(candidate);
      const actualPrice = num(actual);
      return candidatePrice !== null && actualPrice !== null && Math.abs(candidatePrice - actualPrice) <= 1e-8;
    };
    if (validated.status !== 'PLANNED' || validated.planStatus !== 'APPROVED'
      || analysis.status !== validated.status || analysis.planStatus !== validated.planStatus
      || analysis.orderType !== validated.orderType || entryType !== validated.entryType || validated.trade !== direction
      || !sameValidatedPrice(entry, validated.entry)
      || !sameValidatedPrice(sl, validated.stopLoss)
      || !sameValidatedPrice(tp1, validated.tp1)
      || (tp2 !== null && !sameValidatedPrice(tp2, validated.tp2))
      || (tp3 !== null && !sameValidatedPrice(tp3, validated.tp3))
      || isLimitPlan !== validated.entryType.endsWith('LIMIT')) {
      return { ok: false, error: 'Signal does not match server-validated screenshot levels' };
    }
    if (isLimitPlan && (analysis.limitExpiryCandles !== 8 || analysis.limitExpiryTimeframe !== validated.limitExpiryTimeframe)) {
      return { ok: false, error: 'Limit plan failed server validation' };
    }

    const isLong = direction === 'BUY';
    if (isLong && sl >= entry) return { ok: false, error: 'BUY SL must be below entry' };
    if (!isLong && sl <= entry) return { ok: false, error: 'SELL SL must be above entry' };

    if (!isLimitPlan) {
      await supabase
        .from('signals')
        .update({ status: 'CLOSED', is_active: false, closed_at: new Date().toISOString(), result: 'CANCELLED' })
        .eq('pair', pair)
        .in('status', ['LIVE', 'TP1_HIT', 'TP2_HIT'])
        .eq('is_active', true);
    }

    const now = new Date().toISOString();
    const risk = Math.abs(entry - sl);
    const rr = risk > 0 ? (Math.abs(tp1 - entry) / risk).toFixed(1) : '0.0';
    const newsBias = {
      lean: String(analysis.newsPrediction || 'NEUTRAL').toUpperCase(),
      probability: analysis.newsHasEvent ? Math.max(50, Math.min(75, Number(analysis.newsProbability) || 50)) : undefined,
      eventSummary: analysis.newsEvent || undefined,
      bullishScenario: analysis.newsReason || undefined,
      bearishScenario: undefined,
    };

    const normalizedNewsTime = normalizeAnalysisNewsTime(analysis);
    const hasFutureNews = Boolean(
      analysis.newsHasEvent &&
      analysis.newsEvent &&
      normalizedNewsTime &&
      new Date(normalizedNewsTime).getTime() > Date.now(),
    );
    console.log('[signal] news mapping', {
      pair,
      matchedTitle: analysis.newsEvent || null,
      normalizedUtc: normalizedNewsTime,
      nowUtc: new Date().toISOString(),
      remainingSeconds: normalizedNewsTime
        ? Math.floor((new Date(normalizedNewsTime).getTime() - Date.now()) / 1000)
        : null,
      saved: hasFutureNews,
    });

    const signalPayload: any = {
      pair,
      direction,
      bias: isLong ? 'BULLISH' : 'BEARISH',
      score: confidence,
      tier: confidence >= 75 ? 'Strong' : confidence >= 70 ? 'Good' : confidence >= 65 ? 'Valid' : 'Reject',
      confidence: Math.min(10, Math.max(1, Math.round(confidence / 10))),
      entry_price: entry,
      sl,
      original_sl: sl,
      tp1,
      tp2: tp2 ?? null,
      tp3: tp3 ?? null,
      created_at: now,
      status: isLimitPlan ? 'PENDING_APPROVAL' : 'LIVE',
      is_active: !isLimitPlan,
      news_event: hasFutureNews ? String(analysis.newsEvent) : null,
      news_impact: hasFutureNews ? 'HIGH' : null,
      news_time: hasFutureNews ? normalizedNewsTime : null,
      news_prediction: hasFutureNews ? String(analysis.newsPrediction || 'NEUTRAL').toUpperCase() : null,
      news_probability: hasFutureNews ? Math.max(50, Math.min(75, Number(analysis.newsProbability) || 50)) : null,
      news_reason: hasFutureNews ? String(analysis.newsReason || '') : null,
      reason: `[ANALYZER_APPROVED] ${isLimitPlan ? `${entryType} planned, not active until price reaches entry; expiry 8 ${validated.limitExpiryTimeframe} candles. ` : `${direction} immediate entry; `}${analysis.reasoning || 'Manual screenshot signal'}${hasFutureNews ? ` NEWS: ${analysis.newsEvent} — ${analysis.newsPrediction || 'NEUTRAL'} ${analysis.newsProbability || 50}% — ${analysis.newsReason || ''}` : ''}`,
    };

    let { error: insertError } = await supabase.from('signals').insert([signalPayload]);
    if (insertError && /news_(?:event|impact|time|prediction|probability|reason).*column|column.*news_(?:event|impact|time|prediction|probability|reason)/i.test(insertError.message)) {
      const compatiblePayload = { ...signalPayload };
      for (const newsColumn of ['news_event', 'news_impact', 'news_time', 'news_prediction', 'news_probability', 'news_reason']) {
        delete compatiblePayload[newsColumn];
      }
      const retry = await supabase.from('signals').insert([compatiblePayload]);
      insertError = retry.error;
    }
    if (insertError) {
      return { ok: false, error: insertError.message };
    }

    // Telegram broadcast
    const emoji = isLong ? '🟢' : '🔴';
    const msg = `${emoji} <b>4xFiveAI MANUAL SIGNAL</b>\n\n`
      + `Pair: ${pair}\n`
      + `Signal: ${trade}\n\n`
      + `${isLimitPlan ? `${entryType} planned — not active until price reaches entry\nExpiry: ${analysis.limitExpiryLabel || '8 entry-timeframe candles'}\n` : ''}`
      + `Entry: ${entry}\n`
      + `SL: ${sl}\n`
      + `TP1: ${tp1}\n`
      + (tp2 !== null ? `TP2: ${tp2}\n` : '')
      + (tp3 !== null ? `TP3: ${tp3}\n` : '')
      + `RR: 1:${rr}\n`
      + `Confidence: ${confidence}%\n\n`
      + `${analysis.reasoning || ''}\n\n`
      + (analysis.newsHasEvent && analysis.newsEvent
        ? `📰 NEWS: ${analysis.newsEvent}\n`
          + `News bias: ${String(analysis.newsPrediction || 'NEUTRAL').toUpperCase()} `
          + `${Number(analysis.newsProbability) || 50}%\n`
          + `News scenario: ${analysis.newsReason || 'Monitor the event and volatility.'}`
        : '📰 NEWS: No high-impact news scheduled today for this pair.');

    await sendTelegramMessage(msg, process.env.TELEGRAM_VIP_CHAT_ID || undefined);

    // Mark pair as manual override so auto engine skips it
    const { MANUAL_OVERRIDE_PAIRS } = await import('./server/scanner.js');
    MANUAL_OVERRIDE_PAIRS.add(pair);

    return { ok: true, signal: signalPayload };
  }

  function formatSignalTelegramMessage(signal: any, label = 'SIGNAL') {
    const isLong = signal.direction === 'BUY' || signal.direction === 'LONG';
    const emoji = isLong ? '🟢' : '🔴';
    const securedPips = Number(signal.pips_won || 0);
    const confidence = Number(signal.score ?? signal.confidence ?? 0);
    const confidencePercent = Math.min(80, confidence <= 10 ? confidence * 10 : confidence);
    const pipMultiplier = ['XAUUSD', 'XAGUSD'].includes(String(signal.pair).toUpperCase())
      ? 0.1
      : String(signal.pair).toUpperCase().includes('JPY') ? 0.01 : 0.0001;
    const pipsBetween = (target: unknown) => {
      const distance = Math.abs(Number(target) - Number(signal.entry_price ?? signal.entry));
      return Number.isFinite(distance) ? (distance / pipMultiplier).toFixed(1) : '0.0';
    };
    return `${emoji} <b>4xFiveAI ${label}</b>\n\n`
      + `Pair: ${signal.pair}\n`
      + `Signal: ${signal.direction}\n\n`
      + `Entry: ${signal.entry_price ?? signal.entry}\n`
      + `SL: ${signal.sl}\n`
      + `TP1: ${signal.tp1} (+${pipsBetween(signal.tp1)} pips)\n`
      + `TP2: ${signal.tp2} (+${pipsBetween(signal.tp2)} pips)\n`
      + `TP3: ${signal.tp3 ?? 'N/A'}${signal.tp3 != null ? ` (+${pipsBetween(signal.tp3)} pips)` : ''}\n`
      + `Confidence: ${confidencePercent}%\n`
      + (securedPips > 0 ? `Secured pips: +${securedPips.toFixed(1)}\n` : '')
      + `\n💬 <b>Support:</b> <a href="https://t.me/TOFIFX1">Contact support</a>\n`
      + (signal.news_event
        ? `\n📰 <b>News:</b> ${signal.news_event}\n`
          + `Impact: ${String(signal.news_impact || 'N/A').toUpperCase()}\n`
          + `Time: ${signal.news_time || 'Scheduled event time unavailable'}\n`
          + `Analysis: Monitor the event and volatility.`
        : '\n📰 No high-impact news scheduled today for this pair.');
  }

  async function sendSignalTelegram(signal: any, label = 'SIGNAL') {
    return sendTelegramMessage(formatSignalTelegramMessage(signal, label));
  }

  const requireAdmin = async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const authHeader = req.headers.authorization;
    if (!authHeader) return res.status(401).json({ error: "Missing authorization header" });
    const token = authHeader.replace('Bearer ', '');
    const { data: { user }, error } = await supabase.auth.getUser(token);
    if (error || !user) return res.status(401).json({ error: "Invalid token" });
    
    // Check our users table for role = 'ADMIN'
    const { data: userRecords, error: roleError } = await supabase
      .from('users')
      .select('role')
      .ilike('email', String(user.email || '').trim())
      .eq('role', 'ADMIN')
      .limit(1);
    if (roleError || !userRecords?.length) {
        return res.status(403).json({ error: "Forbidden: Admin access required" });
    }
    
    (req as any).user = user;
    next();
  };

  app.post("/api/payments", requireAuth, async (req, res) => {
    if (!supabase) return res.status(500).json({ error: "4x System Error" });
    const { email, network, txid, plan, amount_usd, credits } = req.body;
    const user = (req as any).user;

    if (user.email !== email) {
      return res.status(403).json({ error: "Forbidden: You can only submit payments for your own account" });
    }

    const cleanTxid = String(txid || '').trim();
    if (!cleanTxid) return res.status(400).json({ error: "Transaction hash is required" });

    const selectedPlan = String(plan || 'PRO').toUpperCase();
    const amount = Number(amount_usd || (selectedPlan === 'ELITE' ? 50 : 20));
    const planCredits = Number(credits || (selectedPlan === 'ELITE' ? 100 : 25));
    const methodValue = (network || 'TRC20').toUpperCase();
    const payload = {
      email: user.email,
      method: methodValue === 'BEP20' ? 'USDT_BEP20' : 'USDT_TRC20',
      plan: selectedPlan === 'PREMIUM' ? 'PRO' : selectedPlan,
      amount_usd: amount,
      credits: planCredits,
      destination: cleanTxid,
      tx_hash: cleanTxid,
      status: 'PENDING'
    };

    let insert = await supabase.from('payment_intents').insert([payload]).select('*').single();
    if (insert.error && insert.error.message.includes("'tx_hash' column")) {
      const { tx_hash, ...fallbackPayload } = payload;
      insert = await supabase.from('payment_intents').insert([fallbackPayload]).select('*').single();
    }

    if (insert.error) return res.status(500).json({ error: insert.error.message });

    await sendNotification(user.email, 'Payment Submitted', `We received your payment. Our team will review and activate your account within 24 hours.`, 'payment');
    await notifyAdmin(
      'New Payment Submitted',
      `${user.email} submitted ${selectedPlan} payment.\nMethod: ${payload.method}\nAmount: $${amount}\nCredits: ${planCredits}\nTXID: ${cleanTxid}`,
      'payment_submitted',
      `payment-submitted:${insert.data?.id || cleanTxid}`
    );
    res.json({ success: true, payment: insert.data });
  });

  app.get("/api/payments", requireAdmin, async (req, res) => {
    if (!supabase) return res.status(500).json({ error: "4x System Error" });
    const { data, error } = await supabase.from('payment_intents').select('*').order('created_at', { ascending: false });
    if (error) return res.status(500).json({ error: error.message });
    res.json((data || []).map((payment: any) => ({
      ...payment,
      amount: payment.amount_usd,
      network: payment.method,
      proof_url: payment.method,
      tx_hash: payment.tx_hash || payment.destination,
      txid: payment.tx_hash || payment.destination
    })));
  });

  app.get("/api/payments/:email/status", requireAuth, async (req, res) => {
    if (!supabase) return res.status(500).json({ error: "4x System Error" });
    
    const user = (req as any).user;
    const requestedEmail = req.params.email;
    if (user.email !== requestedEmail) {
      const { data: userRecord } = await supabase.from('users').select('role').eq('email', user.email).single();
      if (userRecord?.role !== 'ADMIN') {
        return res.status(403).json({ error: "Forbidden: email mismatch" });
      }
    }
    const { data, error } = await supabase.from('payment_intents').select('*').eq('email', req.params.email).order('created_at', { ascending: false }).limit(1);
    if (error) return res.status(500).json({ error: error.message });
    res.json(data[0] || null);
  });

  // Admin: approve payment and send notification
  app.post("/api/admin/payments/:id/approve", requireAdmin, async (req, res) => {
    if (!supabase) return res.status(500).json({ error: "4x System Error" });
    const paymentId = req.params.id;
    const { data: payment, error: paymentError } = await supabase.from('payment_intents').select('*').eq('id', paymentId).single();
    if (paymentError || !payment) return res.status(404).json({ error: 'Payment not found' });

    // Validate payment has required fields
    if (!payment.email) return res.status(400).json({ error: 'Payment missing email address' });
    
    // Normalize plan name to PRO if missing
    const userPlan = canonicalPlan(payment.plan);
    const paymentWasAlreadyConfirmed = String(payment.status || '').toUpperCase() === 'CONFIRMED';

    const { record: existingUser, error: existingUserError } = await getUserSubscription(payment.email);
    if (existingUserError) {
      return res.status(500).json({ error: `Failed to load user subscription: ${existingUserError.message}` });
    }

    let nextCredits = 0;

    if (existingUser) {
      nextCredits = paymentWasAlreadyConfirmed
        ? Number(existingUser?.credits || 0)
        : Number(existingUser?.credits || 0) + Number(payment.credits || 0);
      const userUpdateError = await updateUserSubscription(payment.email, canonicalPlan(userPlan), nextCredits);
      if (userUpdateError) return res.status(500).json({ error: `Failed to update user: ${userUpdateError.message}` });
    } else {
      // No users row yet - find their Supabase Auth account so we can create one
      const { data: authUsers, error: authListError } = await supabase.auth.admin.listUsers({ page: 1, perPage: 1000 });
      if (authListError) return res.status(500).json({ error: `Could not look up auth account: ${authListError.message}` });

      const authUser = ((authUsers as any)?.users || []).find(
        (u: any) => (u.email || '').toLowerCase() === String(payment.email).toLowerCase()
      );

      if (!authUser) {
        return res.status(400).json({ error: `No account found for ${payment.email}. Ask the customer to sign up with this exact email first, then approve again.` });
      }

      nextCredits = Number(payment.credits || 0);
      const insertPayload: Record<string, unknown> = {
        email: payment.email,
        password_hash: 'SUPABASE_AUTH_MANAGED',
        role: 'USER',
        plan: canonicalPlan(userPlan),
        plan_status: canonicalPlan(userPlan),
        credits: nextCredits,
      };
      let userInsert = await supabase.from('users').insert([insertPayload]);
      if (userInsert.error && userInsert.error.message.toLowerCase().includes('plan_status')) {
        const { plan_status, ...fallbackPayload } = insertPayload;
        userInsert = await supabase.from('users').insert([fallbackPayload]);
      }

      if (userInsert.error) return res.status(500).json({ error: `Failed to create user record: ${userInsert.error.message}` });
    }

    const { error: paymentUpdateError } = await supabase.from('payment_intents').update({ status: 'CONFIRMED' }).eq('id', paymentId);
    if (paymentUpdateError) return res.status(500).json({ error: paymentUpdateError.message });

    await sendNotification(payment.email, 'Payment Approved', `Congratulations! Your subscription is now active. You have full access to all trading signals and premium features. Welcome to 4xLifeAI!`, 'success');
    await notifyAdmin(
      'Payment Confirmed',
      `${payment.email} was approved.\nPlan: ${payment.plan}\nCredits added: ${payment.credits || 0}\nNew credits: ${nextCredits}`,
      'payment_confirmed',
      `payment-confirmed:${paymentId}`
    );

    res.json({ success: true });
  });

  // Admin: reject payment and send notification
  app.post("/api/admin/payments/:id/reject", requireAdmin, async (req, res) => {
    if (!supabase) return res.status(500).json({ error: "4x System Error" });
    const paymentId = req.params.id;
    const { data: payment, error: paymentError } = await supabase.from('payment_intents').select('*').eq('id', paymentId).single();
    if (paymentError || !payment) return res.status(404).json({ error: 'Payment not found' });

    // Validate payment has email
    if (!payment.email) return res.status(400).json({ error: 'Payment missing email address - cannot send rejection notice' });

    const { error: updateError } = await supabase.from('payment_intents').update({ status: 'REJECTED' }).eq('id', paymentId);
    if (updateError) return res.status(500).json({ error: updateError.message });

    await sendNotification(payment.email, 'Payment Review Update', `We were unable to verify your payment. Please check your transaction details and contact support if you believe this is an error.`, 'warning');
    await notifyAdmin(
      'Payment Rejected',
      `${payment.email} payment was rejected.\nPlan: ${payment.plan || 'N/A'}\nTXID: ${payment.tx_hash || payment.destination || 'N/A'}`,
      'payment_rejected',
      `payment-rejected:${paymentId}`
    );

    res.json({ success: true });
  });



  // Referrals API
  app.get("/api/referrals", requireAuth, async (req, res) => {
    if (!supabase) return res.status(500).json({ error: "4x System Error" });
    const user = (req as any).user;
    const email = user.email;
    
    let { data, error } = await supabase.from('referral_balances').select('*').eq('email', email).single();
    
    if (error && error.message.includes('find the table')) {
       return res.json({
          balance: runtimeReferralBalances[email]?.balance || 0,
          paid_referrals: runtimeReferralBalances[email]?.paid_referrals || 0,
          payouts: runtimePayouts.filter(p => p.email === email).sort((a,b) => b.created_at.localeCompare(a.created_at))
       });
    }

    if (error || !data) {
        await supabase.from('referral_balances').upsert([{ email: email, balance: 0, paid_referrals: 0 }]);
        const fresh = await supabase.from('referral_balances').select('*').eq('email', email).single();
        data = fresh.data;
    }
    
    const { data: payouts } = await supabase.from('payout_requests').select('*').eq('email', email).order('created_at', { ascending: false });
    
    res.json({
        balance: data?.balance || 0,
        paid_referrals: data?.paid_referrals || 0,
        payouts: payouts || []
    });
  });

  app.post("/api/referrals/claim", requireAuth, async (req, res) => {
    if (!supabase) return res.status(500).json({ error: "4x System Error" });
    const user = (req as any).user;
    const email = user.email;

    let { data, error: refError } = await supabase.from('referral_balances').select('*').eq('email', email).single();
    
    if (refError && refError.message.includes('find the table')) {
       const balance = runtimeReferralBalances[email]?.balance || 0;
       if (balance <= 0) return res.status(400).json({ error: "No balance to claim" });
       runtimePayouts.push({ id: crypto.randomUUID(), email: email, amount: balance, status: 'PENDING', created_at: new Date().toISOString() });
       return res.json({ success: true });
    }

    const balance = data?.balance || 0;
    
    if (balance <= 0) return res.status(400).json({ error: "No balance to claim" });
    
    const { error } = await supabase.from('payout_requests').insert([{ email: email, amount: balance }]);
    if (error) return res.status(500).json({ error: error.message });
    
    res.json({ success: true });
  });

  app.post("/api/support", async (req, res) => {
    if (!supabase) return res.status(500).json({ error: "4x System Error" });
    const { user_id, email, subject, message } = req.body;
    
    // We embed email in the message so admin knows who it's from since table may lack email column
    const enrichedMessage = email ? `Contact Email: ${email}\n\n${message}` : message;
    const payload: any = { subject, message: enrichedMessage };
    if (user_id) payload.user_id = user_id;

    const { error } = await supabase.from('support_tickets').insert([payload]);
    
    if (error) {
       console.error("Support insert error:", error);
       return res.status(500).json({ error: error.message });
    }
    res.json({ success: true });
  });

  app.get("/api/limits", (req, res) => {
    res.json(getLimits());
  });

  app.get("/api/admin/limits", async (req, res) => {
    res.json(getLimits());
  });

  app.post("/api/admin/limits", async (req, res) => {
    try {
      const freeDaily = Math.max(1, Math.min(9999, Math.round(Number(req.body?.freeDaily)) || 4));
      const proDaily = Math.max(1, Math.min(9999, Math.round(Number(req.body?.proDaily)) || 30));
      saveLimits({ freeDaily, proDaily });
      res.json({ success: true, ...getLimits() });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.get("/api/admin/prompts", async (req, res) => {
    try {
      res.json(getPrompts());
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post("/api/admin/prompts", async (req, res) => {
    try {
      const { coach_system_instruction, signal_explainer_prompt } = req.body;
      if (!coach_system_instruction || !signal_explainer_prompt) {
        return res.status(400).json({ error: "Missing required prompt configurations" });
      }
      savePrompts({ coach_system_instruction, signal_explainer_prompt });
      res.json({ success: true });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post("/api/admin/tickets/:id/mark-read", async (req, res) => {
    if (!supabase) return res.status(500).json({ error: "4x System Error" });
    const { id } = req.params;
    const { error } = await supabase.from('support_tickets').update({ status: 'READ' }).eq('id', id);
    if (error) return res.status(500).json({ error: error.message });
    res.json({ success: true });
  });

  app.get("/api/admin/payouts", async (req, res) => {
    if (!supabase) return res.status(500).json({ error: "4x System Error" });
    const { data, error } = await supabase.from('payout_requests').select('*').order('created_at', { ascending: false });
    if (error && error.message.includes('find the table')) {
       return res.json(runtimePayouts.sort((a,b) => b.created_at.localeCompare(a.created_at)));
    }
    if (error) return res.status(500).json({ error: error.message });
    res.json(data);
  });

  app.post("/api/admin/payouts/:id/mark-paid", async (req, res) => {
    if (!supabase) return res.status(500).json({ error: "4x System Error" });
    const { data: payout, error: payoutError } = await supabase.from('payout_requests').select('*').eq('id', req.params.id).single();
    
    if (payoutError && payoutError.message.includes('find the table')) {
       const p = runtimePayouts.find(x => x.id === req.params.id);
       if (!p) return res.status(404).json({ error: "Not found" });
       if (p.status !== 'PAID') {
          p.status = 'PAID';
          if (runtimeReferralBalances[p.email]) {
            runtimeReferralBalances[p.email].balance = Math.max(0, runtimeReferralBalances[p.email].balance - p.amount);
          }
       }
       return res.json({ success: true });
    }

    if (!payout) return res.status(404).json({ error: "Not found" });
    
    if (payout.status !== 'PAID') {
        const { error: updateError } = await supabase.from('payout_requests').update({ status: 'PAID' }).eq('id', req.params.id);
        const { data: refData } = await supabase.from('referral_balances').select('*').eq('email', payout.email).single();
        if (refData) {
            await supabase.from('referral_balances').update({ balance: Math.max(0, refData.balance - payout.amount) }).eq('email', payout.email);
        }
        res.json({ success: true });
    } else {
        res.json({ success: true });
    }
  });

  app.get("/api/admin/users", requireAdmin, async (req, res) => {
    if (!supabase) return res.status(500).json({ error: "4x System Error" });
    const authUsersRes = await supabase.auth.admin.listUsers();
    if (authUsersRes.error) return res.status(500).json({ error: authUsersRes.error.message });
    
    const { data: users } = await supabase.from('users').select('*');
    
    const combinedUsers = authUsersRes.data.users.map(u => {
       const matchingRecords = users?.filter(p =>
         p.id === u.id ||
         String(p.email || '').trim().toLowerCase() === String(u.email || '').trim().toLowerCase()
       ) || [];
       const userRecord = matchingRecords.reduce((best: any, candidate: any) => {
         if (!best) return candidate;
         return getCanonicalPlan(candidate) === 'PRO' || Number(candidate?.credits || 0) > Number(best?.credits || 0)
           ? candidate
           : best;
       }, null);
       return {
         ...userRecord,
         id: u.id,
         email: u.email,
         full_name: userRecord?.full_name || u.user_metadata?.full_name || '',
         avatar_url: userRecord?.avatar_url || u.user_metadata?.avatar_url || '',
         plan: getCanonicalPlan(userRecord),
         credits: userRecord?.credits || 0,
         is_admin: userRecord?.role === 'ADMIN',
         created_at: u.created_at,
       };
    });
    res.json(combinedUsers);
  });

  app.post("/api/admin/users/:id/plan", requireAdmin, async (req, res) => {
    if (!supabase) return res.status(500).json({ error: "4x System Error" });
    const { id } = req.params;
    const { plan } = req.body;
    const authUsersRes = await supabase.auth.admin.getUserById(id);
    if (authUsersRes.error || !authUsersRes.data.user?.email) return res.status(404).json({ error: "User not found" });
    const normalizedPlan = canonicalPlan(plan);
    const error = await updateUserSubscription(
      authUsersRes.data.user.email,
      normalizedPlan,
      normalizedPlan === 'FREE' ? 0 : undefined
    );
    if (error) return res.status(500).json({ error: error.message });
    res.json({ success: true });
  });

  app.post("/api/admin/users/:id/delete", requireAdmin, async (req, res) => {
    if (!supabase) return res.status(500).json({ error: "4x System Error" });
    const { id } = req.params;
    const { data, error } = await supabase.auth.admin.deleteUser(id);
    if (error) return res.status(500).json({ error: error.message });
    res.json({ success: true });
  });

  app.post("/api/chat", async (req, res) => {
    try {
      const { prompt, history } = req.body;
      
      const contents = history.map((msg: any) => ({
        role: msg.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: msg.content }]
      }));
      contents.push({ role: 'user', parts: [{ text: prompt }] });

      const prompts = getPrompts();

      const response = await ai.models.generateContent({
        model: 'gemini-2.5-flash',
        contents,
        config: {
          systemInstruction: prompts.coach_system_instruction,
        }
      });
      
      res.json({ success: true, text: response.text });
    } catch (e: any) {
      let errorMessage = 'Failed to get AI response';
      
      if (e.message && e.message.includes('429')) {
          errorMessage = '4xLifeAI Coach is currently experiencing high demand. Please try again in 1 minute.';
      } else if (e.status === 429) {
          errorMessage = '4xLifeAI Coach is currently experiencing high demand. Please try again in 1 minute.';
      } else if (e.message) {
          errorMessage = e.message;
      }

      res.status(500).json({ error: errorMessage });
    }
  });

  const chartAnalyzerUserLimiter = new SlidingWindowRateLimiter(5, 60_000);
  const chartAnalyzerIpLimiter = new SlidingWindowRateLimiter(5, 60_000);
  const chartAnalyzerUsageMutex = new KeyedMutex();
  const chartAnalyzerAuth = createChartAnalyzerAuthMiddleware(async (token) => {
    if (!supabase) throw new Error('auth unavailable');
    const { data: { user }, error } = await supabase.auth.getUser(token);
    if (error || !user) return null;
    return { id: user.id, email: user.email };
  });
  const chartAnalyzerJsonParser = express.json({ limit: MAX_CHART_REQUEST_BYTES });
  const parseChartAnalyzerJson = (req: express.Request, res: express.Response, next: express.NextFunction) => {
    chartAnalyzerJsonParser(req, res, (error: any) => {
      if (!error) return next();
      const status = error.status === 413 || error.type === 'entity.too.large' ? 413 : 400;
      return res.status(status).json({ error: status === 413
        ? 'The request is too large. Each uploaded image must be under 10MB.'
        : 'Please send valid chart images and try again.' });
    });
  };
  const chartAnalyzerRequestSize = (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const contentLength = Number(req.headers['content-length'] || 0);
    if (contentLength > MAX_CHART_REQUEST_BYTES) {
      return res.status(413).json({ error: 'The request is too large. Each uploaded image must be under 10MB.' });
    }
    return next();
  };
  const readChartAnalyzerUsage = async (userId: string, date = utcDateKey()) => {
    if (!supabase) throw new Error('usage storage unavailable');
    const { data, error } = await supabase.auth.admin.getUserById(userId);
    if (error || !data.user) throw new Error('usage lookup failed');
    const saved = data.user.app_metadata?.chart_analyzer_usage;
    const state = saved?.utcDate === date && typeof saved.count === 'number'
      ? { utcDate: date, count: Math.max(0, saved.count), pending: Array.isArray(saved.pending) ? saved.pending : [] }
      : { utcDate: date, count: 0, pending: [] as Array<{ id: string; createdAt: number }> };
    state.pending = state.pending.filter((item: any) => item && Date.now() - Number(item.createdAt) < 15 * 60_000);
    return { user: data.user, state };
  };
  const saveChartAnalyzerUsage = async (userId: string, state: { utcDate: string; count: number; pending: Array<{ id: string; createdAt: number }> }) => {
    if (!supabase) throw new Error('usage storage unavailable');
    const { data, error } = await supabase.auth.admin.getUserById(userId);
    if (error || !data.user) throw new Error('usage lookup failed');
    const { error: updateError } = await supabase.auth.admin.updateUserById(userId, {
      app_metadata: { ...(data.user.app_metadata || {}), chart_analyzer_usage: state },
    });
    if (updateError) throw new Error('usage write failed');
  };
  const chartAnalyzerDailyLimit = async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const user = (req as any).chartAnalyzerUser as { id: string; email?: string | null };
    if (!user.email) return res.status(401).json({ error: CHART_ANALYZER_AUTH_MESSAGE });
    const release = await chartAnalyzerUsageMutex.acquire(user.id);
    let reservationId = '';
    const reservedDate = utcDateKey();
    try {
      const subscription = await getUserSubscription(user.email);
      if (subscription.error) throw subscription.error;
      const plan = getCanonicalPlan(subscription.record);
      const limits = getLimits();
      const { state } = await readChartAnalyzerUsage(user.id, reservedDate);
      const dailyLimitMessage = getDailyLimitMessage(state.count + state.pending.length, plan, limits);
      if (dailyLimitMessage) {
        release();
        return res.status(429).json({ error: dailyLimitMessage, usage: state.count, plan, limits, resetsAt: nextUtcMidnightIso() });
      }
      reservationId = randomUUID();
      state.pending.push({ id: reservationId, createdAt: Date.now() });
      await saveChartAnalyzerUsage(user.id, state);
      release();
      let completed = false;
      (req as any).chartAnalyzerCommitUsage = async (success: boolean) => {
        if (completed) return;
        const releaseFinalize = await chartAnalyzerUsageMutex.acquire(user.id);
        try {
          const finalizeDate = utcDateKey();
          const latest = await readChartAnalyzerUsage(user.id, finalizeDate);
          const pending = latest.state.pending.filter((item: any) => item.id !== reservationId);
          const count = success ? latest.state.count + 1 : latest.state.count;
          await saveChartAnalyzerUsage(user.id, { utcDate: finalizeDate, count, pending });
          if (success) (req as any).chartAnalyzerUsage = { count, plan, limits };
          completed = true;
        } finally {
          releaseFinalize();
        }
      };
      return next();
    } catch {
      release();
      console.error('[chart-analyzer] usage check failed; Gemini was not called');
      return res.status(503).json({ error: 'Chart Analyzer limits are temporarily unavailable. Please try again.' });
    }
  };
  app.get('/api/chart-analyzer/usage', chartAnalyzerAuth, async (req, res) => {
    try {
      const user = (req as any).chartAnalyzerUser as { id: string; email?: string | null };
      if (!user.email) return res.status(401).json({ error: CHART_ANALYZER_AUTH_MESSAGE });
      const subscription = await getUserSubscription(user.email);
      if (subscription.error) throw subscription.error;
      const plan = getCanonicalPlan(subscription.record);
      const limits = getLimits();
      const { state } = await readChartAnalyzerUsage(user.id);
      return res.json({ usage: state.count, plan, limits, resetsAt: nextUtcMidnightIso() });
    } catch {
      return res.status(503).json({ error: 'Chart Analyzer usage is temporarily unavailable. Please try again.' });
    }
  });
  app.post("/api/chart-analyzer", (req, res, next) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    if (!chartAnalyzerIpLimiter.allow(`ip:${ip}`)) {
      return res.status(429).json({ error: CHART_ANALYZER_RATE_LIMIT_MESSAGE });
    }
    return next();
  }, chartAnalyzerAuth, (req, res, next) => {
    const user = (req as any).chartAnalyzerUser as { id: string };
    if (!chartAnalyzerUserLimiter.allow(`user:${user.id}`)) {
      return res.status(429).json({ error: CHART_ANALYZER_RATE_LIMIT_MESSAGE });
    }
    return next();
  }, chartAnalyzerRequestSize, parseChartAnalyzerJson, (req, res, next) => {
    const image1 = parseChartImage(req.body?.imageBase64);
    const image2Value = req.body?.imageBase64_2;
    const image2 = image2Value ? parseChartImage(image2Value) : null;
    if (!image1 || (image2Value && !image2)) {
      return res.status(400).json({ error: 'Please upload valid PNG, JPEG, or WebP chart images under 10MB each.' });
    }
    return next();
  }, chartAnalyzerDailyLimit, async (req, res) => {
    let rawGeminiOutput = '';
    let swingCounts: Array<{ timeframe: string | null; swingHighs: number; swingLows: number }> = [];
    let waitRuleForLog = 'GEMINI_JSON_INCOMPLETE';
    try {
      const { imageBase64, chartType, imageBase64_2, timezone } = req.body;
      
      if (!imageBase64) {
        return res.status(400).json({ error: "No image provided" });
      }

      const image1 = parseChartImage(imageBase64);
      const image2 = imageBase64_2 ? parseChartImage(imageBase64_2) : null;
      if (!image1 || (imageBase64_2 && !image2)) {
        return res.status(400).json({ error: 'Please upload chart images in PNG, JPEG, or WebP format.' });
      }
      const base64Data = image1.data;
      const base64Data2 = image2?.data || '';
      // Fetch the free Forex Factory high-impact calendar for the news bias
      const calendarEvents = await getEconomicCalendar();
      const tz = typeof timezone === 'string' && timezone ? timezone : undefined;
      const calendarBlock = buildCalendarPromptBlock(calendarEvents, tz);
      
      const legacyChartAnalyzerPrompt = `You are the screenshot chart READER for 4xLifeAI. Read visible evidence and return it in the existing analysis JSON shape. You do not make the final trading decision; the server-side strategy judge is authoritative.

HIGH-IMPACT ECONOMIC CALENDAR (red-folder events only, ${tz ? "times in the USER'S LOCAL time" : 'times in GMT/UTC'}):
${calendarBlock}

${base64Data2 ? `TWO-CHART MODE — TWO screenshots are attached:
IMAGE #1 (first image) = the primary chart.
IMAGE #2 (second image) = a second chart for the same instrument.
Read each timeframe from the visible label in the top-left chart header. For TradingView headers, “Euro / U.S. Dollar · 15 · Pepperstone” means 15M and “Euro / U.S. Dollar · 5 · Pepperstone” means 5M. Put both detected intervals in timeframe in image order, such as "15M/5M". Do not assume IMAGE #1 or IMAGE #2 has a particular timeframe.
` : `SINGLE-CHART MODE — read the timeframe from the visible label in the top-left chart header. For example, “Euro / U.S. Dollar · 15 · Pepperstone” means 15M. Put the detected interval in timeframe. Do not infer or assume a timeframe.`}Analyze each attached screenshot in full and report only evidence visible in the images. Do not decide whether the user should trade; the server independently evaluates setup families and validates every output level.

IMPORTANT: Analyze every attached screenshot in full. For the current price, use only the right-axis last-price marker on the lowest-timeframe screenshot. Ignore crosshair OHLC headers, any right-axis tag marked with a “+” crosshair icon, broker BUY/SELL spread boxes, and broker names. If the right-axis last-price marker is not clearly readable, return screenshotMarketPrice="N/A" and trade="WAIT"; never substitute a candle header, round number, or external quote. Use only levels, swings, candle ranges, and structure visibly supported by the screenshots.

Determine:
1. Trend and market structure for each chart separately (higher highs/higher lows, lower highs/lower lows, or mixed)
2. For each chart, visiblePriceRange from the lowest and highest readable price-axis labels, and visible swingHighs/swingLows in chronological order with exact axis prices. Never round or estimate a level.
3. For each chart, the last 20 measurable candle ranges, oldest first, and last 6 readable candles as exact {open, high, low, close} values. If any values are unclear, return no OHLC objects.
4. Momentum and setup-context observations as descriptive evidence only
5. The right-axis last-price marker from the lowest-timeframe chart, never a crosshair, candle header, spread box, or rounded estimate
6. Any readable chart notes or cautions; do not suggest entries, stops, targets, or trade direction
7. Calendar context only from the provided calendar block; do not invent news

NEWS BIAS RULES (use ONLY the calendar events above whose currency matches the detected pair):
- First detect the instrument's currencies (e.g. EURUSD → EUR + USD; XAUUSD/Gold → USD only).
- Pick the single most important upcoming or just-released high-impact event for those currencies. If none match, set newsHasEvent=false.
- Direction logic (how the number moves the currency, then the pair):
  * Actual BEATS forecast → that currency stronger. Actual MISSES forecast → that currency weaker.
  * If not yet released (actual PENDING), lean on Forecast vs Previous (much higher forecast = market expects a strong number = currency-positive bias).
  * Convert the currency effect into a pair direction (base up or quote up), then output BUY or SELL for the pair. Use NEUTRAL only when the calendar clearly implies no directional edge.
- newsProbability: 50-75 integer. Bigger forecast-vs-previous gap or a released beat/miss = higher number. Never above 75 (news is a lean, not a certainty).
- newsReason: ONE short sentence, plain English, scenario/lean language (e.g. "NFP forecast far above previous — a strong number would lift USD and pressure Gold"). Never promise ("will rise"). Never invent numbers not in the calendar.
- newsBigMove: true if the chosen event is still PENDING (not released) and within the next ~48h; otherwise false.
- newsEvent: short label like "NFP · Fri 3:30pm" (event name + day + time EXACTLY as shown in the calendar above).
- newsTime: copy the matching event's normalized UTC timestamp from the calendar data exactly. Never calculate it from the display label, user's timezone, or current time.

MULTI-CHART EVIDENCE RULES (apply when two screenshots are attached):
- Return one chart object per screenshot, in image order. Copy the visible timeframe label, visible axis price range, swing highs and swing lows in chronological order, and recent candle evidence for each image separately.
- Read intervals from visible labels and normalize common aliases such as H1/1H, M15/15/15M, H4/4H, 60/1H, D/1D. Do not infer an unreadable timeframe. The server orders verified intervals from higher to lower; there is no fixed timeframe ratio requirement.
- For each chart, describe trend and swing structure, but treat those labels as descriptive. The server derives structural bias from the ordered visible swing highs and lows.
- Return only exact visible swing prices that fall within that chart's visible price range. Do not round, estimate, copy between screenshots, or create support/resistance values. The server selects nearest support and resistance from the swings, even when the final result is WAIT.
- The current price is only the right-axis last-price marker on the lowest-timeframe screenshot. Ignore crosshair values, OHLC headers, spread boxes, and broker labels. If that marker cannot be read, set screenshotMarketPrice to "N/A".
- For every chart, return up to the most recent 20 measurable candle ranges. For the lowest-timeframe chart, also return the six most recent visible candles as exact {open, high, low, close} values in chronological order. If any candle's values are unclear, omit OHLC evidence for that chart rather than estimating it.
- The server independently evaluates trend continuation, pullback, support/resistance rejection, breakout and retest, liquidity sweep, market structure shift, momentum, and reversal. Each setup family has its own visible-evidence requirements. Do not require all families to pass one shared pattern checklist.
- Gemini's suggested BUY/SELL/WAIT is advisory only. It cannot veto a setup the server independently validates, and it cannot override server validation. The server decides final direction, levels, order type, status, and confidence.
- The server requires a visible structural stop and visible target in correct price order, checks the measured stop distance against entry-chart candle ranges, and rejects an extreme spike in the last three entry candles. A WAIT must name the concrete missing evidence or failed risk check; do not use a generic WAIT response.
- The server calculates setup strength from its validation evidence and caps it at 80. Never treat Gemini's confidence as a score or claim accuracy.
- The server never fabricates a market price, stop, target, swing, candle, or timeframe. Leave unreadable fields empty or mark the price N/A.

The server logs the redacted raw Gemini JSON for successful analyses and failed runs; logs must never contain screenshot data or secrets.


The fields trade, entryType, entry, stopLoss, tp1, tp2, tp3, riskReward, confidence, tfStatus, and tfNote are retained for API compatibility. Treat them as non-authoritative placeholders; the server overwrites decision, prices, timeframe alignment, status, and setup strength after reading the visible evidence. The news fields remain populated only from the supplied economic calendar block.

{
  "instrument": "detected pair",
  "timeframe": "detected TFs in image order separated by /",
  "trend": "Bullish/Bearish/Range",
  "marketStructure": "short description",
  "charts": [
    {
      "timeframe": "visible label from this image",
      "trend": "Bullish/Bearish/Range",
      "marketStructure": "HH + HL, LL + LH, explicit BOS UP/DOWN, or Mixed / Unclear",
      "visiblePriceRange": {"low": 1.0700, "high": 1.0810},
      "swingHighs": [1.0742, 1.0751],
      "swingLows": [1.0728, 1.0719],
      "recentCandleRanges": [0.0002, 0.0003],
      "recentCandles": [
        {"open": 1.0728, "high": 1.0731, "low": 1.0726, "close": 1.0730}
      ]
    }
  ],
  "support": "leave empty; server selects a visible swing low",
  "resistance": "leave empty; server selects a visible swing high",
  "trade": "BUY/SELL/WAIT (advisory only; server decides)",
  "entryType": "BUY LIMIT/SELL LIMIT/BUY STOP/SELL STOP/IMMEDIATE BUY/IMMEDIATE SELL/WAITING",
  "triggerPrice": "price or empty",
  "screenshotMarketPrice": "exact right-axis last-price tag or N/A",
  "entry": "same as screenshotMarketPrice",
  "stopLoss": "visible swing price or empty",
  "tp1": "exact visible swing price or empty",
  "tp2": "exact next visible swing price or empty",
  "tp3": "exact third visible swing price or empty",
  "riskReward": "leave empty; server calculates real TP1 R:R",
  "confidence": 0,
  "reasoning": "explanation",
  "warnings": "risks",
  "newsHasEvent": true/false,
  "newsEvent": "short event label with day and time, or empty string",
  "newsTime": "ISO timestamp for the event in UTC, or empty string",
  "newsPrediction": "BUY/SELL/NEUTRAL",
  "newsProbability": 0,
  "newsReason": "one short scenario sentence, or empty string",
  "newsBigMove": true/false,
  "tfStatus": "ALIGNED/CONFLICT/SINGLE",
  "tfNote": "one short sentence, or empty string"
}`;
      const chartAnalyzerPrompt = CHART_READER_PROMPT;
      
      const expectedChartCount = image2 ? 2 : 1;
      let analysisText = '';
      let readerResponse = null;
      let analysis: any;
      for (let attempt = 0; attempt < 2 && !readerResponse; attempt++) {
        const parts: any[] = [
          { text: chartAnalyzerPrompt },
          { inlineData: { mimeType: image1.mimeType, data: base64Data, mediaResolution: { level: PartMediaResolutionLevel.MEDIA_RESOLUTION_ULTRA_HIGH } } },
        ];
        if (image2) parts.push({ inlineData: { mimeType: image2.mimeType, data: base64Data2, mediaResolution: { level: PartMediaResolutionLevel.MEDIA_RESOLUTION_ULTRA_HIGH } } });
        const response = await ai.models.generateContent({
          model: 'gemini-2.5-flash',
          contents: [{ role: 'user', parts }],
          config: {
            temperature: 0,
            seed: 0,
            responseMimeType: 'application/json',
            responseSchema: CHART_READER_RESPONSE_SCHEMA,
          },
        });
        analysisText = String(response.text || '');
        rawGeminiOutput = analysisText;
        console.info(`[chart-analyzer] raw Gemini JSON attempt ${attempt + 1}: ${redactChartAnalyzerLog(rawGeminiOutput)}`);
        readerResponse = parseChartReaderResponse(analysisText, expectedChartCount);
        if (!readerResponse && attempt === 0) console.warn('[chart-analyzer] incomplete reader JSON; retrying once');
      }
      if (!readerResponse) throw new Error('Gemini reader returned incomplete JSON after one retry');

      const evidence = {
        instrument: readerResponse.instrument,
        price: readerResponse.price,
        charts: readerResponse.charts.map((chart) => ({
          timeframe: chart.timeframe || '',
          swingHighs: chart.swingHighs,
          swingLows: chart.swingLows,
          recentCandleRanges: chart.recentCandleRanges,
          priceAction: chart.priceAction,
        })),
      };
      swingCounts = readerResponse.charts.map((chart) => ({
        timeframe: chart.timeframe,
        swingHighs: chart.swingHighs.length,
        swingLows: chart.swingLows.length,
      }));
      console.info(`[chart-analyzer] reader swing counts: ${redactChartAnalyzerLog(JSON.stringify(swingCounts))}`);
      const decision = decideScreenshotStrategy(evidence);
      analysis = {
        ...decision,
        entryType: decision.entryType,
        status: decision.status,
        limitPlanValidated: decision.planStatus === 'APPROVED' && decision.status === 'PLANNED' && decision.trade !== 'WAIT' && decision.entryType.endsWith('LIMIT'),
        judgeEvidence: evidence,
        analysisProof: decision.planStatus === 'APPROVED' ? createAnalysisProof(evidence, String((req as any).chartAnalyzerUser?.id || '')) : null,
        limitExpiryCandles: decision.entryType.endsWith('LIMIT') ? 8 : undefined,
        limitExpiryTimeframe: decision.limitExpiryTimeframe || undefined,
        newsHasEvent: false,
        newsEvent: '',
        newsTime: null,
        newsPrediction: 'NEUTRAL',
        newsReason: '',
        newsBigMove: false,
      };
      
      if (analysis && typeof analysis === 'object') {
        const eventCurrencies = pairCurrencies(normalizePair(String(analysis.instrument || '')));
        const relevantEvents = getUpcomingHighImpactEvents(calendarEvents, eventCurrencies, tz);
        const matchedNewsTime = analysis.newsEvent
          ? matchCalendarEvent(calendarEvents, String(analysis.newsEvent), eventCurrencies, tz)
          : null;
        const selectedNewsTime = matchedNewsTime || relevantEvents[0]?.timestamp || null;
        analysis.newsTime = selectedNewsTime;
        analysis.newsHasEvent = Boolean(selectedNewsTime);
        analysis.newsStatus = !isEconomicCalendarAvailable()
          ? 'UNAVAILABLE'
          : !analysis.newsHasEvent
            ? 'NO_HIGH_IMPACT'
            : matchedNewsTime
              ? 'HIGH_IMPACT'
              : 'HIGH_IMPACT_UNASSESSED';
        if (!analysis.newsHasEvent) {
          analysis.newsEvent = '';
          analysis.newsTime = null;
          analysis.newsReason = '';
          analysis.newsProbability = undefined;
          analysis.newsBigMove = false;
        } else if (!matchedNewsTime) {
          const nextEvent = relevantEvents[0];
          analysis.newsEvent = nextEvent.event.title;
          analysis.newsPrediction = 'NEUTRAL';
          analysis.newsReason = 'A high-impact event is scheduled for this pair today, but no reliable directional news bias was available.';
          analysis.newsProbability = undefined;
          analysis.newsBigMove = new Date(nextEvent.timestamp).getTime() - Date.now() <= 48 * 60 * 60 * 1000;
        }
        const pred = String(analysis.newsPrediction || '').toUpperCase();
        analysis.newsPrediction = pred === 'BUY' || pred === 'SELL' ? pred : 'NEUTRAL';
        const prob = Number(analysis.newsProbability);
        analysis.newsProbability = analysis.newsHasEvent && isFinite(prob)
          ? Math.max(50, Math.min(75, Math.round(prob)))
          : undefined;
        analysis.newsBigMove = analysis.newsHasEvent && analysis.newsBigMove === true;


      }

      waitRuleForLog = String(analysis.waitRule || 'NONE');
      console.info(`[chart-analyzer] decision: ${redactChartAnalyzerLog(JSON.stringify({ trade: analysis.trade, waitRule: waitRuleForLog, swingCounts }))}`);
      if (analysis.trade === 'WAIT') {
        const waitDiagnostics = {
          rule: waitRuleForLog,
          reason: redactChartAnalyzerLog(analysis.waitReason || analysis.reasoning || '').slice(0, 500),
        };
        console.warn(`[chart-analyzer] WAIT rule: ${redactChartAnalyzerLog(JSON.stringify(waitDiagnostics))}`);
      }

      await (req as any).chartAnalyzerCommitUsage?.(true);
      return res.json({ success: true, analysis, usage: (req as any).chartAnalyzerUsage });
    } catch (e: any) {
      const finalizeUsage = (req as any).chartAnalyzerCommitUsage;
      if (finalizeUsage) await finalizeUsage(false).catch(() => {});
      console.error(`[chart-analyzer] failed run diagnostics: ${redactChartAnalyzerLog(JSON.stringify({ waitRule: waitRuleForLog, swingCounts }))}`);
      if (rawGeminiOutput) {
        console.error(`[chart-analyzer] failed run raw Gemini JSON: ${redactChartAnalyzerLog(rawGeminiOutput)}`);
      } else {
        console.error('[chart-analyzer] failed before Gemini JSON', {
          name: redactChartAnalyzerLog(e?.name || 'Error'),
          status: Number.isFinite(Number(e?.status)) ? Number(e.status) : null,
          message: redactChartAnalyzerLog(e?.message || '').slice(0, 240),
        });
      }
      res.status(500).json({ error: 'Chart analysis is temporarily unavailable. Please try again.' });
    }
  });

  // Admin manual signal routes
  app.post("/api/admin/manual-signal/analyze", requireAdmin, async (req, res) => {
    try {
      const { imageBase64, imageBase64_2, pair, timezone } = req.body;
      if (!imageBase64) return res.status(400).json({ error: 'No image provided' });
      const normalizedPair = normalizePair(pair);
      if (!APPROVED_PAIRS.includes(normalizedPair)) return res.status(400).json({ error: `Invalid pair: ${pair || 'missing'}` });

      const analyzerResponse = await fetch(`${req.protocol}://${req.get('host')}/api/chart-analyzer`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(req.headers.authorization ? { authorization: req.headers.authorization } : {}),
        },
        body: JSON.stringify({ imageBase64, imageBase64_2, timezone, chartType: normalizedPair }),
      });
      const data = await analyzerResponse.json();
      if (!analyzerResponse.ok || !data.success) {
        return res.status(analyzerResponse.status || 500).json({ error: data.error || 'Failed to analyze screenshot' });
      }
      res.json(data);
    } catch (e: any) {
      console.error('[manual-signal/analyze] error:', e);
      res.status(500).json({ error: e.message || 'Failed to analyze screenshot' });
    }
  });

  app.post("/api/admin/manual-signal/send", requireAdmin, async (req, res) => {
    try {
      const { pair, analysis } = req.body;
      if (!pair || !analysis) return res.status(400).json({ error: 'Missing pair or analysis' });
      const normalizedPair = normalizePair(pair || analysis.instrument);
      const detectedPair = normalizePair(analysis.instrument);
      const finalPair = APPROVED_PAIRS.includes(normalizedPair) ? normalizedPair : detectedPair;
      if (!APPROVED_PAIRS.includes(finalPair)) return res.status(400).json({ error: `Invalid pair: ${pair || analysis.instrument || 'missing'}` });

      const trade = String(analysis.trade || '').toUpperCase();
      const isValidatedLimitPlan = analysis.limitPlanValidated === true
        && ((trade === 'BUY' && String(analysis.entryType || '').toUpperCase() === 'BUY LIMIT')
          || (trade === 'SELL' && String(analysis.entryType || '').toUpperCase() === 'SELL LIMIT'));
      if (trade !== 'BUY' && trade !== 'SELL') {
        return res.status(400).json({ error: `Cannot send WAIT signal: ${analysis.trade}` });
      }
      if (analysis.status === 'WAITING' && !isValidatedLimitPlan) {
        return res.status(400).json({ error: 'Plain WAIT results cannot be published' });
      }

      const result = await publishManualSignal(analysis, finalPair, String((req as any).user?.id || ''));
      if (!result.ok) return res.status(400).json({ error: result.error });
      res.json({ success: true, signal: result.signal });
    } catch (e: any) {
      console.error('[manual-signal/send] error:', e);
      res.status(500).json({ error: e.message || 'Failed to publish manual signal' });
    }
  });

  // Admin Signal Builder routes
  app.get("/api/admin/signal-builder/drafts", requireAdmin, async (req, res) => {
    try {
      const user = (req as any).user;
      const result = await listDrafts(String(user?.email || ''));
      if (!result.ok) return res.status(500).json({ error: result.error });
      res.json({ success: true, drafts: result.drafts });
    } catch (e: any) {
      console.error('[signal-builder/drafts] error:', e);
      res.status(500).json({ error: e.message || 'Failed to load drafts' });
    }
  });

  app.post("/api/admin/signal-builder/drafts", requireAdmin, async (req, res) => {
    try {
      const user = (req as any).user;
      const result = await saveDraft(String(user?.email || ''), req.body);
      if (!result.ok) return res.status(500).json({ error: result.error });
      res.json({ success: true, draft: result.draft });
    } catch (e: any) {
      console.error('[signal-builder/drafts save] error:', e);
      res.status(500).json({ error: e.message || 'Failed to save draft' });
    }
  });

  app.delete("/api/admin/signal-builder/drafts/:id", requireAdmin, async (req, res) => {
    try {
      const user = (req as any).user;
      const result = await deleteDraft(req.params.id, String(user?.email || ''));
      if (!result.ok) return res.status(500).json({ error: result.error });
      res.json({ success: true });
    } catch (e: any) {
      console.error('[signal-builder/drafts delete] error:', e);
      res.status(500).json({ error: e.message || 'Failed to delete draft' });
    }
  });

  app.post("/api/admin/signal-builder/preview", requireAdmin, async (req, res) => {
    try {
      const { score, breakdown } = calculateConfidence(req.body);
      const reason = generateReason(req.body);
      res.json({ success: true, confidence: score, breakdown, reason });
    } catch (e: any) {
      console.error('[signal-builder/preview] error:', e);
      res.status(500).json({ error: e.message || 'Failed to preview' });
    }
  });

  app.post("/api/admin/signal-builder/news-predict", requireAdmin, async (req, res) => {
    try {
      const { pair, direction, timezone } = req.body || {};
      if (!pair || !direction) return res.status(400).json({ error: 'Pair and direction required' });
      const events = await getEconomicCalendar();
      const result = await predictNewsFromCalendar(String(pair), String(direction) as 'BUY' | 'SELL', events, timezone ? String(timezone) : undefined);
      if ('error' in result) return res.status(500).json({ error: result.error });
      res.json({ success: true, prediction: result });
    } catch (e: any) {
      console.error('[signal-builder/news-predict] error:', e);
      res.status(500).json({ error: e.message || 'News prediction failed' });
    }
  });

  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

  app.post("/api/admin/signal-builder/publish", requireAdmin, async (req, res) => {
    try {
      const user = (req as any).user;
      const result = await publishBuiltSignal(req.body, String(user?.email || ''));
      if (!result.ok) return res.status(400).json({ error: result.error });
      res.json({ success: true, signal: result.signal });
    } catch (e: any) {
      console.error('[signal-builder/publish] error:', e);
      res.status(500).json({ error: e.message || 'Failed to publish signal' });
    }
  });

  app.get("/api/admin/signal-builder/history", requireAdmin, async (req, res) => {
    try {
      const result = await listAdminSignals(200);
      if (!result.ok) return res.status(500).json({ error: result.error });
      res.json({ success: true, signals: result.signals.map((signal: any) => ({ ...signal, orderType: signalOrderType(signal.direction, signal.reason), planStatus: signalPlanStatus(signal.reason) })) });
    } catch (e: any) {
      console.error('[signal-builder/history] error:', e);
      res.status(500).json({ error: e.message || 'Failed to load history' });
    }
  });

  app.post("/api/admin/signals/:id/move-sl-to-entry", requireAdmin, async (req, res) => {
    try {
      if (!supabase) return res.status(503).json({ error: "Database unavailable" });
      const { data: signal, error: readError } = await supabase
        .from("signals")
        .select("id,status,is_active,pair,direction,entry_price,sl,original_sl,tp1,tp2,tp3,breakeven_at")
        .eq("id", req.params.id)
        .maybeSingle();
      if (readError) {
        if (readError.message.includes("breakeven_at") || readError.message.includes("schema cache")) {
          return res.status(503).json({ error: "Database migration required: add signals.breakeven_at before enabling break-even protection." });
        }
        return res.status(500).json({ error: readError.message });
      }
      if (!signal || signal.is_active === false) return res.status(404).json({ error: "Active signal not found" });
      if (signal.breakeven_at) return res.json({ success: true, signal, alreadyActive: true, telegramSent: null });

      const entry = Number(signal.entry_price);
      const direction = signal.direction === "BUY" || signal.direction === "LONG" ? "BUY" : "SELL";
      const currentStop = Number(signal.sl);
      if (!Number.isFinite(entry) || entry <= 0 || !Number.isFinite(currentStop) || currentStop <= 0) {
        return res.status(400).json({ error: "Signal Entry or Stop Loss is invalid" });
      }
      const wouldLoosenStop = direction === "BUY" ? currentStop > entry : currentStop < entry;
      if (wouldLoosenStop) return res.status(409).json({ error: "The current Stop Loss is already beyond Entry; refusing to reduce protection." });
      const activatedAt = new Date().toISOString();
      const { data: updated, error: updateError } = await supabase
        .from("signals")
        .update({ sl: entry, original_sl: signal.original_sl ?? signal.sl, breakeven_at: activatedAt })
        .eq("id", req.params.id)
        .eq("sl", signal.sl)
        .eq("is_active", true)
        .is("breakeven_at", null)
        .select("*")
        .maybeSingle();
      if (updateError) {
        if (updateError.message.includes("breakeven_at") || updateError.message.includes("schema cache")) {
          return res.status(503).json({ error: "Database migration required: add signals.breakeven_at before enabling break-even protection." });
        }
        return res.status(500).json({ error: updateError.message });
      }
      if (!updated) return res.status(409).json({ error: "Signal was updated or closed. Refresh and try again." });

      let telegramSent = false;
      try {
        telegramSent = await sendTelegramToVipAndFree(
          `🛡️ <b>4xFiveAI — STOP MOVED TO ENTRY</b>\n\n`
          + `Pair: ${signal.pair}\n`
          + `Signal: ${direction}\n`
          + `Entry: ${entry}\n`
          + `New Stop Loss: ${entry}\n`
          + `TP1: ${signal.tp1 ?? "N/A"}\n`
          + `TP2: ${signal.tp2 ?? "N/A"}\n`
          + `TP3: ${signal.tp3 ?? "N/A"}\n\n`
          + `Signal remains active. Monitoring for a return to Entry.`,
        );
      } catch (telegramError: any) {
        console.error("[admin/move-sl-to-entry] telegram update failed:", telegramError?.message || telegramError);
      }
      res.json({ success: true, signal: updated, telegramSent });
    } catch (error: any) {
      console.error("[admin/move-sl-to-entry] failed:", error?.message || error);
      res.status(500).json({ error: error?.message || "Failed to move Stop Loss to Entry" });
    }
  });

  app.post("/api/admin/signals/:id/mark-tp", requireAdmin, async (req, res) => {
    try {
      if (!supabase) return res.status(503).json({ error: "Database unavailable" });
      const level = String(req.body?.level || req.body?.tp_level || "").toUpperCase();
      if (!["SL", "TP1", "TP2", "TP3", "BE", "BREAKEVEN"].includes(level)) return res.status(400).json({ error: "Invalid target" });
      const { data: signal, error: readError } = await supabase.from("signals").select("id,status,is_active,pair,direction,entry_price,sl,tp1,tp2,tp3,pips_won,pips_lost").eq("id", req.params.id).maybeSingle();
      if (readError) return res.status(500).json({ error: readError.message });
      if (!signal || signal.is_active === false) return res.status(404).json({ error: "Active signal not found" });
      const now = new Date().toISOString();
      if (level === "TP1" && ["TP1_HIT", "TP2_HIT", "TP3_HIT"].includes(signal.status)) {
        return res.json({ success: true, signal, alreadySecured: true });
      }
      if (["BE", "BREAKEVEN"].includes(level)) {
        if (!["TP1_HIT", "TP2_HIT"].includes(signal.status)) return res.status(400).json({ error: "Break-even requires TP1 or TP2 secured" });
        const targetPrice = signal.status === "TP2_HIT" ? signal.tp2 : signal.tp1;
        const pipMultiplier = ["XAUUSD", "XAGUSD"].includes(String(signal.pair).toUpperCase()) ? 0.1 : (String(signal.pair).toUpperCase().includes("JPY") ? 0.01 : 0.0001);
        const securedPips = Math.abs(Number(targetPrice) - Number(signal.entry_price)) / pipMultiplier;
        const update = {
          status: "CLOSED",
          is_active: false,
          result: "TP1_SECURED_BE",
          pips_won: securedPips,
          pips_lost: 0,
          closed_at: now,
        };
        const { data: updated, error: updateError } = await supabase.from("signals").update(update).eq("id", req.params.id).eq("is_active", true).select("*").maybeSingle();
        if (updateError) return res.status(500).json({ error: updateError.message });
        if (!updated) return res.status(409).json({ error: "Signal was already closed" });
        await sendTelegramToVipAndFree(
          `🛡️ <b>4xFiveAI — BREAK-EVEN CLOSED</b> ✅\n\n`
          + `Pair: ${signal.pair}\n`
          + `Signal: ${signal.direction === "BUY" || signal.direction === "LONG" ? "🟢 BUY" : "🔴 SELL"}\n`
          + `TP${signal.status === "TP2_HIT" ? "2" : "1"} secured: ${targetPrice} 🎯\n`
          + `Entry protected: ${signal.entry_price} 🛡️\n`
          + `Secured profit: +${securedPips.toFixed(1)} pips 💰\n`
          + `Remaining position: closed at break-even`,
        ).catch((telegramError) => console.error("[TELEGRAM] break-even notification failed:", telegramError));
        return res.json({ success: true, signal: updated });
      }
      if (level === "SL" && ["TP1_HIT", "TP2_HIT", "TP3_HIT"].includes(signal.status)) {
        return res.json({ success: true, signal, protectedByTarget: true });
      }
      const nextStatus = level === "SL" ? "STOP_LOSS_HIT" : level === "TP1" ? "TP1_HIT" : level === "TP2" ? "TP2_HIT" : "TP3_HIT";
      const isLong = signal.direction === "BUY" || signal.direction === "LONG";
      const pipMultiplier = ["XAUUSD", "XAGUSD"].includes(String(signal.pair).toUpperCase()) ? 0.1 : (String(signal.pair).toUpperCase().includes("JPY") ? 0.01 : 0.0001);
      const targetPrice = level === "SL" ? signal.sl : level === "TP1" ? signal.tp1 : level === "TP2" ? signal.tp2 : signal.tp3;
      const targetPips = Math.abs(Number(targetPrice) - Number(signal.entry_price)) / pipMultiplier;
      const update: Record<string, any> = {
        status: nextStatus,
        is_active: level === "TP3" || level === "SL" ? false : true,
        result: level === "SL" ? "LOSS" : level === "TP3" ? "WIN" : "PARTIAL WIN",
      };
      if (level === "TP1") update.tp1_hit_at = now;
      if (level === "TP2") update.tp2_hit_at = now;
      if (level === "TP3") update.tp3_hit_at = now;
      if (level === "TP3" || level === "SL") update.closed_at = now;
      if (level !== "SL") {
        update.pips_won = targetPips;
        update.pips_lost = 0;
      } else {
        update.pips_lost = targetPips;
      }
      const { data: updated, error: updateError } = await supabase.from("signals").update(update).eq("id", req.params.id).eq("is_active", true).select("*").maybeSingle();
      if (updateError) return res.status(500).json({ error: updateError.message });
      if (!updated) return res.status(409).json({ error: "Signal was already updated" });
      const eventIcon = level === "SL" ? "🛑" : level === "TP1" ? "🎯" : level === "TP2" ? "🚀" : "🏆";
      const eventLabel = level === "SL" ? "STOP LOSS HIT" : `${level} SECURED`;
      const outcomeLine = level === "SL"
        ? `Loss: -${targetPips.toFixed(1)} pips 📉`
        : `Secured profit: +${targetPips.toFixed(1)} pips 💰`;
      const vipOutcomeMessage = `${eventIcon} <b>4xFiveAI — ${eventLabel}</b> ✅\n\n`
        + `Pair: ${signal.pair}\n`
        + `Signal: ${signal.direction === "BUY" || signal.direction === "LONG" ? "🟢 BUY" : "🔴 SELL"}\n`
        + `Entry: ${signal.entry_price}\n`
        + `${level}: ${targetPrice} ${level === "SL" ? "🛑" : "🎯"}\n`
        + `${outcomeLine}\n`
        + (level === "TP1" ? "Remaining position: protected at Entry 🛡️ while waiting for TP2" : level === "TP2" ? "Remaining position: protected at Entry 🛡️ while waiting for TP3" : "");
      if (level === "TP1" || level === "TP2" || level === "TP3") {
        await sendTelegramOutcomeToVipAndFree(
          vipOutcomeMessage,
          formatFreeTpHitMessage(signal.pair, signal.direction === "BUY" || signal.direction === "LONG" ? "BUY" : "SELL", level, targetPrice, signal.entry_price),
        ).catch((telegramError) => console.error(`[TELEGRAM] ${level} notification failed:`, telegramError));
      } else {
        await sendTelegramToVipAndFree(vipOutcomeMessage)
          .catch((telegramError) => console.error(`[TELEGRAM] ${level} notification failed:`, telegramError));
      }
      res.json({ success: true, signal: updated });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || "Failed to mark target" });
    }
  });

  app.post("/api/admin/signals/:id/send-telegram", requireAdmin, async (req, res) => {
    try {
      if (!supabase) return res.status(503).json({ error: "Database unavailable" });
      const { data: signal, error } = await supabase
        .from("signals")
        .select("id,pair,direction,entry_price,sl,tp1,tp2,tp3,confidence,score,pips_won,news_event,news_impact,news_time")
        .eq("id", req.params.id)
        .maybeSingle();
      if (error) return res.status(500).json({ error: error.message });
      if (!signal) return res.status(404).json({ error: "Signal not found" });
      const telegramSent = await sendTelegramMessage(formatSignalTelegramMessage(signal, "SIGNAL UPDATE"), process.env.TELEGRAM_FREE_CHAT_ID || undefined);
      if (!telegramSent) return res.status(502).json({ error: "Telegram message failed" });
      res.json({ success: true, telegramSent: true });
    } catch (error: any) {
      console.error("[admin/send-telegram] failed", {
        signalId: req.params.id,
        stack: error?.stack || String(error),
        message: error?.message || String(error),
      });
      res.status(500).json({ error: error?.message || "Failed to send Telegram message" });
    }
  });

  app.post("/api/admin/signals/:id/send-telegram-channel", requireAdmin, async (req, res) => {
    try {
      if (!supabase) return res.status(503).json({ error: "Database unavailable" });
      const channel = String(req.body?.channel || "").toUpperCase();
      if (channel !== "FREE" && channel !== "VIP") return res.status(400).json({ error: "Invalid Telegram channel" });
      const chatId = channel === "VIP" ? process.env.TELEGRAM_VIP_CHAT_ID : process.env.TELEGRAM_FREE_CHAT_ID;
      if (!chatId) return res.status(503).json({ error: `Telegram ${channel.toLowerCase()} channel is not configured` });
      const { data: signal, error } = await supabase
        .from("signals")
        .select("id,pair,direction,entry_price,sl,tp1,tp2,tp3,confidence,score,pips_won,news_event,news_impact,news_time")
        .eq("id", req.params.id)
        .maybeSingle();
      if (error) return res.status(500).json({ error: error.message });
      if (!signal) return res.status(404).json({ error: "Signal not found" });
      const telegramSent = await sendTelegramMessage(
        formatSignalTelegramMessage(signal, "SIGNAL UPDATE"),
        chatId,
      );
      if (!telegramSent) return res.status(502).json({ error: "Telegram message failed" });
      res.json({ success: true, telegramSent: true, channel });
    } catch (error: any) {
      console.error("[admin/send-telegram-channel] failed", {
        signalId: req.params.id,
        channel: req.body?.channel,
        stack: error?.stack || String(error),
        message: error?.message || String(error),
      });
      res.status(500).json({ error: error?.message || "Failed to send Telegram message" });
    }
  });

  app.post("/api/admin/signals/:id/cancel", requireAdmin, async (req, res) => {
    try {
      if (!supabase) return res.status(503).json({ error: "Database unavailable" });
      const { data: signal, error: readError } = await supabase
        .from("signals")
        .select("id,pair,direction,is_active,status")
        .eq("id", req.params.id)
        .maybeSingle();
      if (readError) return res.status(500).json({ error: readError.message });
      if (!signal || signal.is_active === false) return res.status(404).json({ error: "Active signal not found" });

      const { data: updated, error: updateError } = await supabase
        .from("signals")
        .update({
          status: "CLOSED",
          is_active: false,
          result: "CANCELLED",
          closed_at: new Date().toISOString(),
        })
        .eq("id", req.params.id)
        .eq("is_active", true)
        .select("*")
        .maybeSingle();
      if (updateError) return res.status(500).json({ error: updateError.message });
      if (!updated) return res.status(409).json({ error: "Signal was already closed" });

      const { MANUAL_OVERRIDE_PAIRS } = await import("./server/scanner.js");
      MANUAL_OVERRIDE_PAIRS.delete(signal.pair);
      const telegramSent = await sendTelegramMessage(
        `⚪ <b>4xFiveAI — SIGNAL CANCELLED</b>\n\n`
        + `Pair: ${signal.pair}\n`
        + `Signal: ${signal.direction === "BUY" || signal.direction === "LONG" ? "🟢 BUY" : "🔴 SELL"}\n`
        + `Status: Cancelled before trade result\n`
        + `Outcome: 0 pips — no profit, no loss\n`
        + `Reason: Administrative correction / market conditions`
      );
      res.json({ success: true, signal: updated, telegramSent });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || "Failed to cancel signal" });
    }
  });

  app.post("/api/admin/signals/clear", requireAdmin, async (_req, res) => {
    try {
      if (!supabase) return res.status(503).json({ error: "Database unavailable" });
      const { data, error } = await supabase
        .from("signals")
        .delete()
        .not("id", "is", null)
        .select("id");
      if (error) return res.status(500).json({ error: error.message });
      const { MANUAL_OVERRIDE_PAIRS } = await import('./server/scanner.js');
      MANUAL_OVERRIDE_PAIRS.clear();
      res.json({ success: true, cleared: data?.length || 0 });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || "Failed to clear active signals" });
    }
  });

  // Test-only route to trigger notifications
  app.post("/api/test/trigger-notification", async (req, res) => {
    if (process.env.NODE_ENV === "production") {
      return res.status(403).json({ error: "Not allowed in production environment" });
    }

    try {
      if (!supabase) return res.status(500).json({ error: "4x System Error" });

      const { data: profiles } = await supabase.from('profiles').select('id');
      if (!profiles || profiles.length === 0) return res.status(404).json({ error: "No user profiles found to send notifications to" });

      const testNotifications = [];
      const timestamp = new Date().toISOString();

      for (const profile of profiles) {
         testNotifications.push({
             user_id: profile.id,
             title: 'New Premium Signal',
             message: 'Signal generated for EURUSD (LONG). Score: 12/14. Confidence: 89%.',
             created_at: timestamp
         });
         testNotifications.push({
             user_id: profile.id,
             title: 'Payment Approved',
             message: 'Your payment (TX123456789) has been approved. Subscription activated!',
             created_at: timestamp
         });
         testNotifications.push({
             user_id: profile.id,
             title: 'New Trade Signal',
             message: 'Signal generated for GBPUSD (SHORT)',
             created_at: timestamp
         });
         testNotifications.push({
             user_id: profile.id,
             title: 'Support Ticket Resolved',
             message: 'Your support ticket "Cannot access Elite Scanners" has been resolved.',
             created_at: timestamp
         });
      }

      const { error } = await supabase.from('notifications').insert(testNotifications);
      if (error) throw error;

      res.json({ success: true, message: `Inserted 4 test notifications for ${profiles.length} users.` });
    } catch (e: any) {
      console.error("Error inserting test notifications:", e);
      res.status(500).json({ error: e.message });
    }
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath, {
      setHeaders: (res, filePath) => {
        if (path.extname(filePath) === '.html' || path.basename(filePath) === 'sw.js') {
          res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
        }
      },
    }));

    const injectSupabaseConfig = (html: string) => {
      let url = (process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || '').replace(/^["']|["']$/g, '').trim();
      const key = (process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || '').replace(/^["']|["']$/g, '').trim();
      // Supabase client expects the base URL only, not /rest/v1/ or /auth/v1/
      url = url.replace(/\/(rest|auth)\/v1\/?$/i, '').replace(/\/$/, '');
      if (!url || !key) return html;
      const script = `<script>window.__SUPABASE_CONFIG__={url:${JSON.stringify(url)},key:${JSON.stringify(key)}}</script>`;
      return html.replace('<head>', `<head>${script}`);
    };

    // For Express 4.x
    app.get('*', (req, res) => {
      const indexPath = path.join(distPath, 'index.html');
      fs.readFile(indexPath, 'utf8', (err, html) => {
        if (err) {
          console.error('Failed to read index.html:', err);
          return res.status(500).send('Server error');
        }
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
        res.send(injectSupabaseConfig(html));
      });
    });
  }

  app.listen(Number(PORT), "0.0.0.0", () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
