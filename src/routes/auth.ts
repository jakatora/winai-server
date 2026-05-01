import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import { db } from '../db';
import { signToken, requireAuth, AuthPayload } from '../middleware/auth';

const router = Router();

// POST /api/auth/register
router.post('/register', async (req: Request, res: Response): Promise<void> => {
  const { email, password } = req.body as { email?: string; password?: string };

  if (!email || !password) { res.status(400).json({ error: 'Email i hasło są wymagane' }); return; }
  if (password.length < 6) { res.status(400).json({ error: 'Hasło musi mieć co najmniej 6 znaków' }); return; }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { res.status(400).json({ error: 'Nieprawidłowy email' }); return; }

  const existing = db.prepare(`SELECT id FROM users WHERE email=?`).get(email.toLowerCase());
  if (existing) { res.status(409).json({ error: 'Konto z tym emailem już istnieje' }); return; }

  const hash = await bcrypt.hash(password, 12);
  const result = db.prepare(`INSERT INTO users (email, password) VALUES (?, ?)`).run(email.toLowerCase(), hash);
  const userId = Number(result.lastInsertRowid);

  const payload: AuthPayload = { userId, email: email.toLowerCase(), isPremium: false };
  res.status(201).json({ token: signToken(payload), user: { id: userId, email, isPremium: false } });
});

// POST /api/auth/login
router.post('/login', async (req: Request, res: Response): Promise<void> => {
  const { email, password } = req.body as { email?: string; password?: string };
  if (!email || !password) { res.status(400).json({ error: 'Email i hasło są wymagane' }); return; }

  const user = db.prepare(`SELECT * FROM users WHERE email=?`).get(email.toLowerCase()) as
    { id: number; email: string; password: string; is_premium: number; premium_until: string | null } | undefined;

  if (!user || !(await bcrypt.compare(password, user.password))) {
    res.status(401).json({ error: 'Nieprawidłowy email lub hasło' }); return;
  }

  const premiumActive = user.is_premium === 1 &&
    (!user.premium_until || new Date(user.premium_until) > new Date());

  const payload: AuthPayload = { userId: user.id, email: user.email, isPremium: premiumActive };
  res.json({ token: signToken(payload), user: { id: user.id, email: user.email, isPremium: premiumActive } });
});

// GET /api/auth/me — refresh user info
router.get('/me', requireAuth, (req: Request, res: Response): void => {
  const u = req.user!;
  const row = db.prepare(`SELECT is_premium, premium_until, created_at FROM users WHERE id=?`).get(u.userId) as
    { is_premium: number; premium_until: string | null; created_at: string } | undefined;

  if (!row) { res.status(404).json({ error: 'Nie znaleziono użytkownika' }); return; }

  const premiumActive = row.is_premium === 1 &&
    (!row.premium_until || new Date(row.premium_until) > new Date());

  res.json({
    id:          u.userId,
    email:       u.email,
    isPremium:   premiumActive,
    premiumUntil: row.premium_until,
    createdAt:   row.created_at,
  });
});

// POST /api/auth/activate-premium — admin endpoint for manual activation
router.post('/activate-premium', requireAuth, (req: Request, res: Response): void => {
  const { secret, days = 30 } = req.body as { secret?: string; days?: number };

  if (secret !== process.env.ADMIN_SECRET) {
    res.status(403).json({ error: 'Nieprawidłowy klucz aktywacji' }); return;
  }

  const until = new Date();
  until.setDate(until.getDate() + Number(days));
  const untilStr = until.toISOString().split('T')[0];

  db.prepare(`UPDATE users SET is_premium=1, premium_until=? WHERE id=?`).run(untilStr, req.user!.userId);
  res.json({ message: `Premium aktywowane do ${untilStr}`, premiumUntil: untilStr });
});

export default router;
