// Petits garde-fous HTTP sans dépendance : limitation de débit par adresse IP et en-têtes de sécurité.
import type { NextFunction, Request, Response } from 'express';

/** Limite simple à fenêtre fixe : `max` requêtes par `windowMs` et par adresse IP. */
export function rateLimit(windowMs: number, max: number) {
  const hits = new Map<string, { count: number; resetAt: number }>();
  let lastSweep = Date.now();
  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    if (now - lastSweep > windowMs) {
      for (const [ip, entry] of hits) if (entry.resetAt <= now) hits.delete(ip);
      lastSweep = now;
    }
    const ip = req.ip ?? 'inconnu';
    const entry = hits.get(ip);
    if (!entry || entry.resetAt <= now) {
      hits.set(ip, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }
    entry.count += 1;
    if (entry.count > max) {
      res.setHeader('Retry-After', String(Math.ceil((entry.resetAt - now) / 1000)));
      res.status(429).json({ error: 'Trop de requêtes, réessayez dans un instant.' });
      return;
    }
    next();
  };
}

const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

/** Variable CORS_ORIGINS : origines séparées par des virgules (ex. adresse du site statique). */
export function parseCorsOrigins(raw: string | undefined): string[] {
  if (!raw) return [];
  return [...new Set(raw.split(',').map((o) => o.trim().replace(/\/+$/, '')).filter(Boolean))];
}

/**
 * CORS de l'API : origines listées (correspondance exacte) et même origine, sans cookies.
 * Une origine refusée n'obtient aucun en-tête (le navigateur bloque la lecture) et son prévol reçoit 403.
 */
export function apiCors(allowedOrigins: readonly string[]) {
  const allowed = new Set(allowedOrigins);
  return (req: Request, res: Response, next: NextFunction) => {
    res.vary('Origin');
    const origin = req.get('origin');
    const permitted = origin !== undefined && (allowed.has(origin) || origin === `${req.protocol}://${req.get('host')}`);
    if (permitted) res.setHeader('Access-Control-Allow-Origin', origin);
    if (req.method !== 'OPTIONS' || origin === undefined || !req.get('access-control-request-method')) {
      next();
      return;
    }
    if (!permitted) {
      res.status(403).json({ error: 'Origine non autorisée' });
      return;
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET, PUT, DELETE, POST');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Workspace-Key');
    res.setHeader('Access-Control-Max-Age', '600');
    res.status(204).end();
  };
}

export function securityHeaders(withCsp: boolean) {
  return (_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (withCsp) res.setHeader('Content-Security-Policy', CONTENT_SECURITY_POLICY);
    next();
  };
}
