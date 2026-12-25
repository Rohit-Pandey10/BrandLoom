/**
 * Production-ready Rate Limiting Middleware (ESM, Zero Dependencies)
 *
 * Deployment modes:
 * - Distributed (recommended on Vercel): set UPSTASH_REDIS_REST_URL and
 *   UPSTASH_REDIS_REST_TOKEN to enforce limits atomically across all serverless
 *   instances using Upstash Redis REST (atomic Lua EVAL, single HTTP round-trip).
 * - Fallback (local / single-instance): bounded in-memory Map with lazy expiry
 *   pruning and oldest-key eviction to prevent memory-exhaustion DoS.
 *   NOTE: On Vercel serverless without Redis env vars, in-memory state is scoped
 *   per warm Lambda instance only.
 */

const DEFAULT_MAX_ENTRIES = 10_000;
const CLEANUP_INTERVAL_MS = 60_000;
const UPSTASH_TIMEOUT_MS = 1_500;
const REDIS_WARN_INTERVAL_MS = 60_000;
const REDIS_COOLDOWN_MS = 30_000;

const ATOMIC_INCR_SCRIPT = [
  'local current = redis.call("INCR", KEYS[1])',
  'if current == 1 then',
  '  redis.call("PEXPIRE", KEYS[1], ARGV[1])',
  'end',
  'local pttl = redis.call("PTTL", KEYS[1])',
  'if pttl < 0 then',
  '  redis.call("PEXPIRE", KEYS[1], ARGV[1])',
  '  pttl = tonumber(ARGV[1])',
  'end',
  'return { current, pttl }'
].join('\n');

let lastRedisWarningAt = 0;
let redisCooldownUntil = 0;

function logRedisWarning(message) {
  const now = Date.now();
  if (now - lastRedisWarningAt >= REDIS_WARN_INTERVAL_MS) {
    lastRedisWarningAt = now;
    console.warn(`[rateLimit] ${message}`);
  }
}

function getUpstashConfig() {
  const url = (process.env.UPSTASH_REDIS_REST_URL || '').trim().replace(/\/+$/, '');
  const token = (process.env.UPSTASH_REDIS_REST_TOKEN || '').trim();
  if (!url || !token) return null;
  return { url, token };
}

/**
 * Normalizes an IP string (strips IPv6-mapped IPv4 prefix).
 */
export function normalizeIp(ip) {
  if (!ip || typeof ip !== 'string') return 'unknown';
  const trimmed = ip.trim();
  return trimmed.startsWith('::ffff:') ? trimmed.slice(7) : trimmed;
}

/**
 * Safely derives the client IP relying on Express `trust proxy` configuration
 * (never blindly trusting the spoofable leftmost X-Forwarded-For entry).
 */
export function getClientIp(req) {
  if (req?.ip) return normalizeIp(req.ip);
  if (req?.socket?.remoteAddress) return normalizeIp(req.socket.remoteAddress);
  return 'unknown';
}

/**
 * Creates a bounded in-memory fixed-window store with lazy pruning.
 * Does not register setInterval timers so serverless/test processes exit cleanly.
 */
function createMemoryStore(maxEntries = DEFAULT_MAX_ENTRIES) {
  const buckets = new Map();
  let lastCleanupAt = Date.now();

  function prune(now) {
    for (const [key, entry] of buckets) {
      if (entry.resetAt <= now) {
        buckets.delete(key);
      }
    }
    while (buckets.size >= maxEntries) {
      const oldestKey = buckets.keys().next().value;
      if (oldestKey === undefined) break;
      buckets.delete(oldestKey);
    }
    lastCleanupAt = now;
  }

  return {
    increment(key, windowMs) {
      const now = Date.now();
      if (now - lastCleanupAt >= CLEANUP_INTERVAL_MS || buckets.size >= maxEntries) {
        prune(now);
      }

      const existing = buckets.get(key);
      if (!existing || existing.resetAt <= now) {
        const entry = { count: 1, resetAt: now + windowMs };
        buckets.set(key, entry);
        return { count: entry.count, resetAt: entry.resetAt, pttlMs: windowMs };
      }

      existing.count += 1;
      return {
        count: existing.count,
        resetAt: existing.resetAt,
        pttlMs: Math.max(0, existing.resetAt - now)
      };
    },
    size: () => buckets.size,
    reset: () => buckets.clear()
  };
}

/**
 * Atomically increments a key in Upstash Redis via REST API EVAL.
 * Returns null on missing config, timeout, or error so caller falls back cleanly.
 */
async function incrementUpstash(key, windowMs) {
  const config = getUpstashConfig();
  if (!config) return null;

  // Circuit breaker: skip Upstash during cooldown so an outage never stalls every request
  if (Date.now() < redisCooldownUntil) return null;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), UPSTASH_TIMEOUT_MS);

  try {
    const response = await fetch(`${config.url}/pipeline`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify([
        ['EVAL', ATOMIC_INCR_SCRIPT, '1', key, String(windowMs)]
      ]),
      signal: controller.signal
    });

    if (!response.ok) {
      throw new Error(`Upstash HTTP ${response.status}`);
    }

    const data = await response.json();
    const first = Array.isArray(data) ? data[0] : null;
    if (!first || first.error || !Array.isArray(first.result)) {
      throw new Error(first?.error || 'Unexpected Upstash pipeline response');
    }

    const count = Number(first.result[0]);
    const pttlMs = Math.max(0, Number(first.result[1]) || windowMs);
    if (!Number.isFinite(count) || count < 1) {
      throw new Error('Invalid counter returned from Upstash');
    }

    redisCooldownUntil = 0;
    return { count, resetAt: Date.now() + pttlMs, pttlMs };
  } catch (err) {
    redisCooldownUntil = Date.now() + REDIS_COOLDOWN_MS;
    logRedisWarning(`Upstash unavailable (${err.message}); backing off for ${REDIS_COOLDOWN_MS / 1000}s and using in-memory limiter.`);
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
}

export function _resetRedisCircuitBreaker() {
  redisCooldownUntil = 0;
  lastRedisWarningAt = 0;
}

export function isDistributedRateLimitConfigured() {
  return Boolean(getUpstashConfig());
}

/**
 * Factory for Express rate-limiting middleware.
 *
 * @param {Object} options
 * @param {string} options.name - Logical limiter bucket name (e.g. 'auth-login')
 * @param {number} options.windowMs - Fixed window duration in ms
 * @param {number} options.max - Max requests allowed per window per key
 * @param {string} [options.message] - Client-facing 429 message
 * @param {Function} [options.keyGenerator] - Returns identifier string for req
 * @param {Function} [options.skip] - Returns true to bypass rate limiting
 * @param {number} [options.maxEntries] - Max in-memory keys before eviction
 */
export function createRateLimiter({
  name,
  windowMs,
  max,
  message = 'Too many requests. Please slow down and try again shortly.',
  keyGenerator = getClientIp,
  skip = null,
  maxEntries = DEFAULT_MAX_ENTRIES
}) {
  const prefix = (process.env.RATE_LIMIT_KEY_PREFIX || 'brandloom:rl').trim();
  const memoryStore = createMemoryStore(maxEntries);

  const middleware = async (req, res, next) => {
    // Never rate-limit CORS preflight requests
    if (req.method === 'OPTIONS') return next();
    if (typeof skip === 'function' && skip(req)) return next();

    const identifier = String(keyGenerator(req) || 'unknown').slice(0, 128);
    const key = `${prefix}:${name}:${identifier}`;

    let result = await incrementUpstash(key, windowMs);
    if (!result) {
      result = memoryStore.increment(key, windowMs);
    }

    const remaining = Math.max(0, max - result.count);
    const retryAfterSec = Math.max(1, Math.ceil(result.pttlMs / 1000));

    res.setHeader('RateLimit-Limit', String(max));
    res.setHeader('RateLimit-Remaining', String(remaining));
    res.setHeader('RateLimit-Reset', String(retryAfterSec));

    if (result.count > max) {
      res.setHeader('Retry-After', String(retryAfterSec));
      return res.status(429).json({
        error: 'Too Many Requests',
        message,
        retryAfter: retryAfterSec
      });
    }

    return next();
  };

  middleware._resetMemoryStore = () => memoryStore.reset();
  middleware._memoryStoreSize = () => memoryStore.size();
  return middleware;
}

/**
 * Key generator that scopes authenticated routes to verified user ID,
 * falling back to client IP if unauthenticated.
 */
function userOrIpKey(req) {
  if (req?.user?.id) return `user:${req.user.id}`;
  return `ip:${getClientIp(req)}`;
}

// ---------------------------------------------------------------------------
// Preconfigured tiered limiters
// ---------------------------------------------------------------------------

const MINUTE = 60 * 1000;
const FIFTEEN_MINUTES = 15 * 60 * 1000;

/** Global backstop for all /api/* routes (applied before body parsing). */
export const globalApiLimiter = createRateLimiter({
  name: 'global-api',
  windowMs: FIFTEEN_MINUTES,
  max: 300,
  message: 'Too many API requests from this address. Please try again later.'
});

/** Strict limiters for authentication endpoints (brute-force & bcrypt DoS protection). */
export const authRegisterLimiter = createRateLimiter({
  name: 'auth-register',
  windowMs: FIFTEEN_MINUTES,
  max: 10,
  message: 'Too many registration attempts. Please try again in a few minutes.'
});

export const authLoginLimiter = createRateLimiter({
  name: 'auth-login',
  windowMs: FIFTEEN_MINUTES,
  max: 15,
  message: 'Too many login attempts. Please wait before trying again.'
});

export const authGoogleLimiter = createRateLimiter({
  name: 'auth-google',
  windowMs: FIFTEEN_MINUTES,
  max: 20,
  message: 'Too many Google sign-in attempts. Please wait before trying again.'
});

export const authMeLimiter = createRateLimiter({
  name: 'auth-me',
  windowMs: MINUTE,
  max: 60,
  keyGenerator: userOrIpKey,
  message: 'Too many session check requests. Please slow down.'
});

/** Short-burst ceiling shared across all AI/LLM interview endpoints. */
export const aiBurstLimiter = createRateLimiter({
  name: 'ai-burst',
  windowMs: MINUTE,
  max: 15,
  message: 'You are sending AI requests too quickly. Please pause for a moment.'
});

/** Tiered per-endpoint AI/LLM limiters (protects Groq/Gemini quotas & cost). */
export const aiExpandPitchLimiter = createRateLimiter({
  name: 'ai-expand-pitch',
  windowMs: FIFTEEN_MINUTES,
  max: 30,
  message: 'Pitch expansion limit reached. Please try again shortly.'
});

export const aiStartInterviewLimiter = createRateLimiter({
  name: 'ai-start',
  windowMs: FIFTEEN_MINUTES,
  max: 20,
  message: 'Too many new interviews started. Please try again shortly.'
});

export const aiNextQuestionLimiter = createRateLimiter({
  name: 'ai-next',
  windowMs: FIFTEEN_MINUTES,
  max: 60,
  message: 'Interview question rate limit reached. Please try again shortly.'
});

export const aiCompileBrandKitLimiter = createRateLimiter({
  name: 'ai-compile',
  windowMs: FIFTEEN_MINUTES,
  max: 15,
  message: 'Brand kit compilation limit reached. Please try again shortly.'
});

/** Tiered MongoDB / storage limiters for authenticated brand library routes. */
export const brandsReadLimiter = createRateLimiter({
  name: 'brands-read',
  windowMs: MINUTE,
  max: 60,
  keyGenerator: userOrIpKey,
  message: 'Too many brand library read requests. Please slow down.'
});

export const brandsWriteLimiter = createRateLimiter({
  name: 'brands-write',
  windowMs: FIFTEEN_MINUTES,
  max: 40,
  keyGenerator: userOrIpKey,
  message: 'Too many brand library updates. Please try again shortly.'
});

export const brandsSyncLimiter = createRateLimiter({
  name: 'brands-sync',
  windowMs: FIFTEEN_MINUTES,
  max: 10,
  keyGenerator: userOrIpKey,
  message: 'Too many guest sync requests. Please try again later.'
});

export default {
  createRateLimiter,
  getClientIp,
  normalizeIp,
  isDistributedRateLimitConfigured,
  globalApiLimiter,
  authRegisterLimiter,
  authLoginLimiter,
  authGoogleLimiter,
  authMeLimiter,
  aiBurstLimiter,
  aiExpandPitchLimiter,
  aiStartInterviewLimiter,
  aiNextQuestionLimiter,
  aiCompileBrandKitLimiter,
  brandsReadLimiter,
  brandsWriteLimiter,
  brandsSyncLimiter
};
