import type { Express } from 'express';

const canonicalHost = 'www.4xlifeaipro.com';
const supportedHosts = new Set(['4xlifeaipro.com', canonicalHost]);

export function registerCanonicalHostRedirect(app: Pick<Express, 'use'>) {
  app.use((req, res, next) => {
    const forwardedHost = req.get('x-forwarded-host')?.split(',')[0].trim();
    const hostname = (forwardedHost ? forwardedHost.split(':')[0] : req.hostname).toLowerCase();
    if (!supportedHosts.has(hostname)) return next();

    const forwardedProtocol = req.get('x-forwarded-proto')?.split(',')[0].trim().toLowerCase();
    const isHttps = req.secure || forwardedProtocol === 'https';
    if (hostname !== canonicalHost || !isHttps) {
      return res.redirect(308, `https://${canonicalHost}${req.originalUrl}`);
    }

    return next();
  });
}
