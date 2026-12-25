import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import brandRoutes from './routes/brandRoutes.js';
import authRoutes from './routes/authRoutes.js';
import brandHistoryRoutes from './routes/brandHistoryRoutes.js';
import { connectDB, isDbConnected } from './config/db.js';
import { isLlmConfigured } from './utils/llmClient.js';
import { globalApiLimiter } from './middleware/rateLimitMiddleware.js';

dotenv.config();

// Connect to MongoDB Atlas (or graceful resilient fallback)
connectDB();

const app = express();
const PORT = process.env.PORT || 5001;
const CLIENT_ORIGIN = process.env.CLIENT_URL || process.env.CLIENT_ORIGIN || 'http://localhost:5173';

// Trust reverse proxy hop(s) (Vercel = 1) so req.ip reflects the real client IP safely
const rawTrustProxy = (process.env.TRUST_PROXY || '').trim();
const trustProxy = rawTrustProxy === ''
  ? 1
  : rawTrustProxy === 'true'
    ? true
    : rawTrustProxy === 'false'
      ? false
      : /^\d+$/.test(rawTrustProxy)
        ? Number(rawTrustProxy)
        : rawTrustProxy;
app.set('trust proxy', trustProxy);

// Strict CORS whitelist — only explicitly allowed origins pass
const allowedOrigins = [
  CLIENT_ORIGIN,
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:3000'
].filter(Boolean);

const corsOptions = {
  origin: (origin, callback) => {
    // Allow requests with no Origin header (curl, mobile apps, server-to-server)
    if (!origin) return callback(null, true);
    // Allow explicitly whitelisted origins or any local development port
    if (allowedOrigins.includes(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
      return callback(null, true);
    }
    // Allow known deployment platform subdomains
    if (
      origin.endsWith('.vercel.app') ||
      origin.endsWith('.netlify.app') ||
      origin.endsWith('.railway.app') ||
      origin.endsWith('.render.com')
    ) {
      return callback(null, true);
    }
    // Reject all other origins with a proper CORS error
    return callback(new Error(`CORS policy violation: Origin ${origin} not allowed`));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  exposedHeaders: ['RateLimit-Limit', 'RateLimit-Remaining', 'RateLimit-Reset', 'Retry-After']
};

app.use(cors(corsOptions));

// Request logging middleware (captures 429s, 413s, and normal traffic)
app.use((req, res, next) => {
  const start = Date.now();
  res.on('finish', () => {
    const duration = Date.now() - start;
    console.log(`[HTTP] ${req.method} ${req.path} -> ${res.statusCode} (${duration}ms)`);
  });
  next();
});

// Health check endpoints (exempt from rate limiting)
app.get(['/health', '/api/health'], (req, res) => {
  const provider = (process.env.LLM_PROVIDER || 'groq').split('#')[0].replace(/['"]/g, '').trim().toLowerCase();
  res.json({
    status: 'ok',
    service: 'brand-builder-server',
    provider,
    dbConnected: isDbConnected(),
    groqConfigured: Boolean(process.env.GROQ_API_KEY),
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
    model: provider === 'groq' ? 'llama-3.3-70b-versatile' : (process.env.GEMINI_MODEL || 'gemini-2.5-flash'),
    uptime: process.uptime()
  });
});

// Global API rate-limit backstop (runs before JSON parsing to shed floods cheaply)
app.use('/api', globalApiLimiter);

// Route-scoped JSON body size caps (mounted before global fallback because
// express.json() is a no-op once req._body is already true)
app.use('/api/auth', express.json({ limit: '16kb' }));
app.use('/api/interview', express.json({ limit: '64kb' }));
app.use('/api/brands', express.json({ limit: '1mb' }));
app.use(express.json({ limit: '100kb' }));

// Mount Brand Interview API routes
app.use('/api/interview', brandRoutes);

// Mount Authentication & User Management routes
app.use('/api/auth', authRoutes);

// Mount Brand History & Library routes
app.use('/api/brands', brandHistoryRoutes);

// Global Error Handler
app.use((err, req, res, next) => {
  if (err?.type === 'entity.too.large' || err?.status === 413) {
    return res.status(413).json({
      error: 'Payload Too Large',
      message: 'Request body exceeds the maximum allowed size for this endpoint.'
    });
  }

  if (err?.type === 'entity.parse.failed' || (err instanceof SyntaxError && err?.status === 400)) {
    return res.status(400).json({
      error: 'Bad Request',
      message: 'Invalid JSON request body.'
    });
  }

  if (typeof err?.message === 'string' && err.message.startsWith('CORS policy violation:')) {
    return res.status(403).json({
      error: 'Forbidden',
      message: 'Origin not allowed by CORS policy.'
    });
  }

  console.error('[server] Uncaught server error:', err);
  const isProd = process.env.NODE_ENV === 'production';
  return res.status(500).json({
    error: 'Internal Server Error',
    message: isProd ? 'An unexpected error occurred.' : err.message
  });
});

if (process.env.NODE_ENV !== 'test' && !process.env.VERCEL) {
  const server = app.listen(PORT, () => {
    const provider = (process.env.LLM_PROVIDER || 'groq').split('#')[0].replace(/['"]/g, '').trim().toLowerCase();
    console.log('----------------------------------------------------');
    console.log(`⚡ BrandLoom Backend running on http://localhost:${PORT}`);
    console.log(`🤖 Primary LLM Provider: ${provider.toUpperCase()} (${provider === 'groq' ? 'llama-3.3-70b-versatile' : (process.env.GEMINI_MODEL || 'gemini-2.5-flash')})`);
    console.log(`🔄 Fallback Engine: ${process.env.GEMINI_API_KEY ? 'Gemini API' : 'Domain-Adaptive Mock Engine'}`);
    console.log('----------------------------------------------------');
  });

  // Protect standalone server against Slowloris / hung connections
  server.requestTimeout = 30_000;
  server.headersTimeout = 35_000;
  server.keepAliveTimeout = 65_000;
}

export default app;
