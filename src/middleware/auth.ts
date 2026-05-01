import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { db } from '../db';

const JWT_SECRET = process.env.JWT_SECRET ?? 'fallback_secret_change_me';

export interface AuthPayload {
  userId: number;
  email: string;
  isPremium: boolean;
}

// Extends Express Request with optional user
declare global {
  namespace Express {
    interface Request {
      user?: AuthPayload;
    }
  }
}

/** Verifies JWT and attaches user to req.user. Always calls next(). */
export function optionalAuth(req: Request, _res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) { next(); return; }
  try {
    const token = header.slice(7);
    const payload = jwt.verify(token, JWT_SECRET) as AuthPayload;
    // Re-check premium status from DB in case it expired
    const row = db.prepare(`SELECT is_premium, premium_until FROM users WHERE id=?`).get(payload.userId) as
      { is_premium: number; premium_until: string | null } | undefined;
    if (row) {
      const premiumActive = row.is_premium === 1 &&
        (!row.premium_until || new Date(row.premium_until) > new Date());
      req.user = { ...payload, isPremium: premiumActive };
    } else {
      req.user = payload;
    }
  } catch {
    // Invalid token — continue as anonymous
  }
  next();
}

/** Requires valid JWT. Returns 401 if missing/invalid. */
export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) { res.status(401).json({ error: 'Brak tokenu autoryzacji' }); return; }
  try {
    const payload = jwt.verify(header.slice(7), JWT_SECRET) as AuthPayload;
    req.user = payload;
    next();
  } catch {
    res.status(401).json({ error: 'Token wygasł lub nieprawidłowy' });
  }
}

/** Requires premium subscription. Returns 403 if not premium. */
export function requirePremium(req: Request, res: Response, next: NextFunction): void {
  requireAuth(req, res, () => {
    if (!req.user?.isPremium) {
      res.status(403).json({
        error: 'Ta funkcja wymaga konta Premium',
        code: 'PREMIUM_REQUIRED',
      });
      return;
    }
    next();
  });
}

export function signToken(payload: AuthPayload): string {
  return jwt.sign(payload, JWT_SECRET, { expiresIn: '30d' });
}
