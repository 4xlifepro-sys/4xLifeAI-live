import { sendTelegramMessage } from "./telegram.js";

// Session definitions (UTC times)
interface TradingSession {
  name: string;
  emoji: string;
  startUTC: number; // hours
  endUTC: number;
  timezone: string;
}

const TRADING_SESSIONS: TradingSession[] = [
  { name: "Asian", emoji: "🌅", startUTC: 22, endUTC: 8, timezone: "Tokyo/Singapore" },
  { name: "BD/Indian", emoji: "🌄", startUTC: 3, endUTC: 12, timezone: "Dhaka" },
  { name: "London", emoji: "🇬🇧", startUTC: 8, endUTC: 17, timezone: "London" },
  { name: "New York", emoji: "🗽", startUTC: 13, endUTC: 22, timezone: "New York" },
];

function getCurrentSession(): TradingSession | null {
  const now = new Date();
  const utcHour = now.getUTCHours();

  for (const session of TRADING_SESSIONS) {
    if (session.startUTC <= session.endUTC) {
      // Normal range (e.g., 8-17)
      if (utcHour >= session.startUTC && utcHour < session.endUTC) {
        return session;
      }
    } else {
      // Wrapping range (e.g., 22-8, means 22-24, 0-8)
      if (utcHour >= session.startUTC || utcHour < session.endUTC) {
        return session;
      }
    }
  }
  return null;
}

interface MarketStatus {
  session: TradingSession;
  time: string;
}

function generateMarketStatus(): MarketStatus {
  const session = getCurrentSession();
  if (!session) {
    throw new Error("No active trading session");
  }

  return {
    session,
    time: new Date().toISOString(),
  };
}

function generateMarketVisualization(status: MarketStatus): string {
  return `
╔════════════════════════════════════════════════╗
║  ${status.session.emoji}  ${status.session.name.toUpperCase()} SESSION UPDATE
║  ${status.session.timezone}
╚════════════════════════════════════════════════╝

📊 SYSTEM STATUS
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

⚙️ Automatic signal generation: DISABLED

🔍 Analysis: Customer-submitted chart screenshots only

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

⏰ ${new Date(status.time).toUTCString().slice(0, 16)} UTC
✨ 4xFiveAI Signal Engine
`;
}

async function generateSessionMessage(status: MarketStatus): Promise<string> {
  return `${status.session.emoji} <b>${status.session.name} Session Update</b>\n\n`
    + `Automatic signal generation is disabled. Screenshot analysis is customer-initiated.`;
}

async function sendSessionUpdate(): Promise<void> {
  try {
    const status = generateMarketStatus();
    console.log(`📢 [SESSION] Sending ${status.session.name} session update...`);

    // Generate formatted market visualization + text message
    const visualization = generateMarketVisualization(status);
    const messageText = await generateSessionMessage(status);

    // Combine into one comprehensive message
    const fullMessage = visualization + "\n" + messageText;

    // Send to Telegram
    const chatId = process.env.TELEGRAM_DEFAULT_CHAT_ID;
    if (!chatId) {
      console.log("Telegram chat ID not configured, skipping session message");
      return;
    }

    await sendTelegramMessage(fullMessage, chatId);
    console.log(`✅ [SESSION] ${status.session.name} update sent to Telegram`);
  } catch (error) {
    console.error("Failed to send session update:", error);
  }
}

function getNextSessionMessageTime(): number {
  const now = new Date();
  // Schedule for next UTC midnight (00:00) — one message per 24 hours
  const tomorrow = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0));
  return tomorrow.getTime();
}

export function startSessionMessaging(): void {
  console.log("🎯 [SESSION] Daily session messaging system initialized");
  console.log("📅 [SESSION] Sends ONE market update per UTC day at 00:00 UTC");

  let nextMessageTime = getNextSessionMessageTime();

  const scheduleNextMessage = () => {
    const now = Date.now();
    const delay = Math.max(0, nextMessageTime - now);

    console.log(`⏰ [SESSION] Next daily message in ${Math.round(delay / 1000 / 60)} minutes`);

    setTimeout(async () => {
      await sendSessionUpdate();
      nextMessageTime = getNextSessionMessageTime();
      scheduleNextMessage();
    }, delay);
  };

  scheduleNextMessage();
}

// Export for manual testing
export { getCurrentSession, generateMarketStatus, sendSessionUpdate };
