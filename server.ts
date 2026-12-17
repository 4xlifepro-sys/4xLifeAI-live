import 'dotenv/config';
import express from "express";
import { listDrafts, saveDraft, deleteDraft, listAdminSignals } from './server/signal-draft-store.js';
import { registerChartAnalysisRoute } from './server/chart-analysis-route.js';
import path from "path";
import fs from "fs";
import { createServer as createViteServer } from "vite";
import { startExistingSignalTracker } from "./server/existing-signal-tracker.js";
import { startSessionMessaging, sendSessionUpdate } from "./server/sessionMessaging.js";
import { supabase } from './server/supabase.js';
import { formatFreeTpHitMessage, sendTelegramMessage, sendTelegramOutcomeToVipAndFree, sendTelegramToVipAndFree } from './server/telegram.js';

import { GoogleGenAI } from "@google/genai";

const adminAlertCooldown = new Map<string, number>();
let notificationsTableAvailable = true;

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

const DEFAULT_COACH_SYSTEM_INSTRUCTION = "You are the 4xLifeAI Coach. Provide concise educational guidance about risk management, position sizing, trading psychology, and market terminology. Do not generate trading signals, choose BUY or SELL, or invent market evidence.";

function getPrompts() {
  try {
    const data = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'prompts.json'), 'utf8'));
    const instruction = typeof data?.coach_system_instruction === 'string'
      ? data.coach_system_instruction.trim().slice(0, 20000)
      : '';
    return { coach_system_instruction: instruction || DEFAULT_COACH_SYSTEM_INSTRUCTION };
  } catch {
    return { coach_system_instruction: DEFAULT_COACH_SYSTEM_INSTRUCTION };
  }
}

function savePrompts(prompts: { coach_system_instruction: string }) {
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
  const ai = process.env.GEMINI_API_KEY ? new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY }) : null;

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

  app.use(express.json({ limit: '30mb' }));
  app.use((req, res, next) => {
    res.on('finish', () => {
      if (req.path.startsWith('/api/') && res.statusCode >= 500) {
        console.error(`[API ERROR] ${req.method} ${req.path} returned ${res.statusCode}`);
      }
    });
    next();
  });

  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok", uptime: process.uptime(), timestamp: new Date().toISOString() });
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
          aiConfidence: d.aiConfidence ?? ((d.confidence || 0) * 10),
          score: d.score ?? d.aiConfidence ?? ((d.confidence || 0) * 10),
        })));
        return;
      }
    }
    res.json([]);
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
        }));
        openTrades = allTrades.filter((t: any) => t.is_active);
        closedTrades = allTrades.filter((t: any) => !t.is_active && t.result);
      }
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

    res.json({
      openTrades,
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
        consecutiveLosses,
      },
      telemetry: { trackingMode: 'existing-signals-only' },
    });
  });

  const priceCache: { timestamp: number; data: any[] } = { timestamp: 0, data: [] };
  const PRICE_CACHE_TTL = 5000;
  const approved = [
    'XAUUSD',
    'EURUSD', 'GBPUSD', 'USDJPY', 'AUDUSD', 'USDCAD',
    'BTCUSD', 'ETHUSD', 'SOLUSD',
  ];
  const safePriceErrors = new Set(['symbol_not_found', 'no_trendbars', 'quote_timestamp_unavailable', 'invalid_close']);

  app.get("/api/prices", async (_req, res) => {
    const cachedQuoteCount = priceCache.data.filter((item: any) => typeof item.price === 'number' && Number.isFinite(item.price) && item.price > 0).length;
    if (cachedQuoteCount > 0 && Date.now() - priceCache.timestamp < PRICE_CACHE_TTL) {
      return res.json({ status: cachedQuoteCount === approved.length ? 'ok' : 'partial', prices: priceCache.data, cached: true });
    }

    try {
      const liveModule: any = await import('./server/live-market-feed.js');
      const missingCredentials = liveModule.getMissingCTraderCredentialNames();
      if (missingCredentials.length > 0) {
        console.error('[API /api/prices] cTrader feed is not configured.', { missingCredentials });
        return res.status(503).json({
          status: 'unavailable',
          code: 'CTRADER_CREDENTIALS_MISSING',
          message: 'Live prices are unavailable because the cTrader connection is not fully configured.',
          missing_env: missingCredentials,
          prices: [],
        });
      }

      const results: any[] = [];
      for (const [index, pair] of approved.entries()) {
        const item = await liveModule.getLatestPrice(pair);
        const { raw, error, ...price } = item;
        results.push({
          ...price,
          ...(error ? { error: safePriceErrors.has(error) ? error : 'quote_unavailable' } : {}),
        });
        if (index !== approved.length - 1) {
          await new Promise(r => setTimeout(r, 35));
        }
      }

      const successfulCount = results.filter(item => typeof item.price === 'number' && Number.isFinite(item.price) && item.price > 0).length;
      if (successfulCount > 0) {
        priceCache.timestamp = Date.now();
        priceCache.data = results;
      }

      if (successfulCount === 0) {
        console.error('[API /api/prices] cTrader returned no valid quotes.');
        return res.status(503).json({
          status: 'unavailable',
          code: 'NO_LIVE_QUOTES',
          message: 'No live prices are currently available from cTrader.',
          prices: results,
          cached: false,
        });
      }

      return res.json({
        status: successfulCount === approved.length ? 'ok' : 'partial',
        prices: results,
        cached: false,
      });
    } catch (error) {
      const errorName = error instanceof Error ? error.name : 'UnknownError';
      console.error('[API /api/prices] request failed.', { errorName });
      return res.status(503).json({
        status: 'unavailable',
        code: 'PRICE_FEED_UNAVAILABLE',
        message: 'Live prices are temporarily unavailable.',
        prices: [],
        cached: false,
      });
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
    const token = req.headers.authorization?.match(/^Bearer\s+(\S+)$/i)?.[1];
    if (!token) return res.status(401).json({ error: "Sign in required" });
    if (!supabase) return res.status(503).json({ error: "Authentication is unavailable" });
    try {
      const { data: { user }, error } = await supabase.auth.getUser(token);
      if (error || !user) return res.status(401).json({ error: "Invalid token" });
      (req as any).user = user;
      next();
    } catch {
      return res.status(503).json({ error: "Authentication is unavailable" });
    }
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
        timeframe: d.timeframe,
        signal_type: d.signal_type,
        trigger_price: d.trigger_price,
        strategy: d.strategy,
        trend: d.trend,
        analysis_reason: d.analysis_reason,
        confidence: d.confidence,
        aiConfidence: d.aiConfidence ?? ((d.confidence || 0) * 10),
        score: d.score ?? d.aiConfidence ?? ((d.confidence || 0) * 10),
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
      
      const mapped = (data || []).map((d: any) => ({
        id: d.id,
        pair: d.pair,
        direction: d.direction,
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

  registerChartAnalysisRoute(app, requireAuth, ai);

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

  app.get("/api/admin/prompts", requireAdmin, async (req, res) => {
    try {
      res.json(getPrompts());
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post("/api/admin/prompts", requireAdmin, async (req, res) => {
    try {
      const coach_system_instruction = typeof req.body?.coach_system_instruction === 'string'
        ? req.body.coach_system_instruction.trim().slice(0, 20000)
        : '';
      if (!coach_system_instruction) {
        return res.status(400).json({ error: "Missing coach prompt configuration" });
      }
      savePrompts({ coach_system_instruction });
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

  app.post("/api/chat", requireAuth, async (req, res) => {
    try {
      const { prompt, history } = req.body;
      
      const contents = history.map((msg: any) => ({
        role: msg.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: msg.content }]
      }));
      contents.push({ role: 'user', parts: [{ text: prompt }] });

      const prompts = getPrompts();
      if (!ai) return res.status(503).json({ error: 'AI services are temporarily unavailable.' });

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

  app.get("/api/admin/signal-builder/history", requireAdmin, async (req, res) => {
    try {
      const result = await listAdminSignals(200);
      if (!result.ok) return res.status(500).json({ error: result.error });
      res.json({ success: true, signals: result.signals });
    } catch (e: any) {
      console.error('[signal-builder/history] error:', e);
      res.status(500).json({ error: e.message || 'Failed to load history' });
    }
  });

  app.post("/api/admin/copilot-signal/:id/status", requireAdmin, async (req, res) => {
    try {
      if (!supabase) return res.status(503).json({ error: "Database unavailable" });
      const requested = String(req.body?.status || '').toUpperCase();
      const allowed: Record<string, { status: string; isActive: boolean; result: string | null }> = {
        'WAITING FOR TRIGGER': { status: 'WAITING_TRIGGER', isActive: true, result: null },
        'ACTIVE': { status: 'LIVE', isActive: true, result: null },
        'TP1 HIT': { status: 'TP1_HIT', isActive: true, result: null },
        'TP2 HIT': { status: 'TP2_HIT', isActive: true, result: null },
        'TP3 HIT': { status: 'TP3_HIT', isActive: false, result: 'TP3' },
        'SL HIT': { status: 'STOP_LOSS_HIT', isActive: false, result: 'SL' },
        'CANCELLED': { status: 'CLOSED', isActive: false, result: 'CANCELLED' },
        'EXPIRED': { status: 'CLOSED', isActive: false, result: 'EXPIRED' },
      };
      const mapped = allowed[requested];
      if (!mapped) return res.status(400).json({ error: 'Invalid status. Allowed: ' + Object.keys(allowed).join(', ') });
      const now = new Date().toISOString();
      const update: any = { status: mapped.status, is_active: mapped.isActive, updated_at: now };
      if (!mapped.isActive) {
        update.closed_at = now;
        update.result = mapped.result;
      }
      const { data: updated, error } = await supabase.from('signals').update(update).eq('id', req.params.id).select('*').maybeSingle();
      if (error) return res.status(500).json({ error: error.message });
      if (!updated) return res.status(404).json({ error: 'Signal not found' });
      res.json({ success: true, signal: updated });
    } catch (e: any) {
      console.error('[copilot-signal/status] error:', e);
      res.status(500).json({ error: e.message || 'Failed to update status' });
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
    app.use(express.static(distPath));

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
        res.send(injectSupabaseConfig(html));
      });
    });
  }

  app.listen(Number(PORT), "0.0.0.0", () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
    if (process.env.STAGING_SAFE_MODE !== 'true') {
      void ensureAdminUser().catch(error => console.error('[AUTH] Admin bootstrap failed:', error?.message || error));
      void startExistingSignalTracker().catch(error => console.error('[TRACKER] Existing-signal tracker failed to start:', error?.message || error));
      startSessionMessaging();
    }
  });
}

startServer();
