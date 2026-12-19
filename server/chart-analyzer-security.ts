import type { NextFunction, Request, Response } from 'express';

export const MAX_CHART_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_CHART_REQUEST_BYTES = 32 * 1024 * 1024;
export const CHART_ANALYZER_AUTH_MESSAGE = 'Please sign in to use Chart Analyzer.';
export const CHART_ANALYZER_DAILY_LIMIT_MESSAGE = 'You have reached your daily Chart Analyzer limit. Please try again after 00:00 UTC or upgrade your plan.';
export const CHART_ANALYZER_RATE_LIMIT_MESSAGE = 'Too many analysis requests. Please wait a minute and try again.';

export type ChartImage = { mimeType: 'image/png' | 'image/jpeg' | 'image/webp'; data: string };
export type ChartAnalyzerUser = { id: string; email?: string | null };
type UserResolver = (token: string) => Promise<ChartAnalyzerUser | null>;

export function parseChartImage(value: unknown): ChartImage | null {
  const match = String(value || '').match(/^data:(image\/(?:png|jpe?g|webp));base64,([A-Za-z0-9+/]+={0,2})$/i);
  if (!match || match[2].length % 4 !== 0) return null;
  const mimeType = match[1].toLowerCase().replace('image/jpg', 'image/jpeg') as ChartImage['mimeType'];
  const data = match[2];
  const decoded = Buffer.from(data, 'base64');
  if (!decoded.length || decoded.length > MAX_CHART_IMAGE_BYTES || decoded.toString('base64') !== data) return null;
  const validSignature = mimeType === 'image/png'
    ? decoded.length >= 24
      && decoded.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
      && decoded.toString('ascii', 12, 16) === 'IHDR'
    : mimeType === 'image/jpeg'
      ? decoded.length >= 4 && decoded[0] === 0xff && decoded[1] === 0xd8 && decoded[2] === 0xff && decoded[decoded.length - 2] === 0xff && decoded[decoded.length - 1] === 0xd9
      : decoded.length >= 20
        && decoded.toString('ascii', 0, 4) === 'RIFF'
        && decoded.toString('ascii', 8, 12) === 'WEBP'
        && decoded.readUInt32LE(4) === decoded.length - 8
        && ['VP8 ', 'VP8L', 'VP8X'].includes(decoded.toString('ascii', 12, 16));
  return validSignature ? { mimeType, data } : null;
}

export function createChartAnalyzerAuthMiddleware(resolveUser: UserResolver) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const token = req.headers.authorization?.match(/^Bearer\s+(\S+)$/i)?.[1];
    if (!token) return res.status(401).json({ error: CHART_ANALYZER_AUTH_MESSAGE });
    try {
      const user = await resolveUser(token);
      if (!user?.id) return res.status(401).json({ error: CHART_ANALYZER_AUTH_MESSAGE });
      (req as any).chartAnalyzerUser = user;
      return next();
    } catch {
      return res.status(503).json({ error: 'Sign-in verification is temporarily unavailable. Please try again.' });
    }
  };
}

export class SlidingWindowRateLimiter {
  private readonly windows = new Map<string, number[]>();

  constructor(private readonly maximum: number, private readonly windowMs: number, private readonly now: () => number = Date.now) {}

  allow(key: string): boolean {
    const current = this.now();
    const active = (this.windows.get(key) || []).filter((timestamp) => current - timestamp < this.windowMs);
    if (active.length >= this.maximum) {
      this.windows.set(key, active);
      return false;
    }
    active.push(current);
    this.windows.set(key, active);
    if (this.windows.size > 5000) {
      for (const [existingKey, timestamps] of this.windows) {
        if (!timestamps.some((timestamp) => current - timestamp < this.windowMs)) this.windows.delete(existingKey);
      }
    }
    return true;
  }
}

export class KeyedMutex {
  private readonly queues = new Map<string, Promise<void>>();

  async acquire(key: string): Promise<() => void> {
    const previous = this.queues.get(key) || Promise.resolve();
    let releaseCurrent = () => {};
    const current = new Promise<void>((resolve) => { releaseCurrent = resolve; });
    const queued = previous.then(() => current);
    this.queues.set(key, queued);
    await previous;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      releaseCurrent();
      if (this.queues.get(key) === queued) this.queues.delete(key);
    };
  }
}

export function dailyLimitReached(count: number, plan: 'FREE' | 'PRO', limits: { freeDaily: number; proDaily: number }): boolean {
  const limit = plan === 'PRO' ? limits.proDaily : limits.freeDaily;
  return count >= limit;
}

export function nextUtcMidnightIso(date = new Date()): string {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1)).toISOString();
}

export function getDailyLimitMessage(count: number, plan: 'FREE' | 'PRO', limits: { freeDaily: number; proDaily: number }): string | null {
  return dailyLimitReached(count, plan, limits) ? CHART_ANALYZER_DAILY_LIMIT_MESSAGE : null;
}

export function utcDateKey(date = new Date()): string {
  return date.toISOString().slice(0, 10);
}


