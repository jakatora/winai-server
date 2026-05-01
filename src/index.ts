import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import authRoutes    from './routes/auth';
import matchesRoutes from './routes/matches';
import { startScheduler } from './services/scheduler';

const app = express();
const PORT = Number(process.env.PORT ?? 3000);

// ─── Security middleware ───────────────────────────────────────────────────────

app.use(helmet());
app.use(cors({
  origin: ['http://localhost:8081', 'exp://localhost:8081', /\.expo\.dev$/],
  credentials: true,
}));
app.use(express.json({ limit: '1mb' }));

// Rate limiting — 100 req/15min per IP
app.use('/api', rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Zbyt wiele żądań, spróbuj później' },
}));

// Stricter limit for auth endpoints
app.use('/api/auth', rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: { error: 'Zbyt wiele prób logowania' },
}));

// ─── Routes ───────────────────────────────────────────────────────────────────

app.use('/api/auth',    authRoutes);
app.use('/api/matches', matchesRoutes);

app.get('/health', (_req, res) => {
  res.json({ status: 'ok', time: new Date().toISOString() });
});

app.use((_req, res) => res.status(404).json({ error: 'Nie znaleziono' }));

// ─── Start ─────────────────────────────────────────────────────────────────────

app.listen(PORT, () => {
  console.log(`[Server] WinAI API running on port ${PORT}`);
  startScheduler();
});

export default app;
