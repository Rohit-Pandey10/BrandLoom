import jwt from 'jsonwebtoken';
import dotenv from 'dotenv';

dotenv.config();

function getJwtSecret() {
  const secret = (process.env.JWT_SECRET || '').trim();
  return secret || null;
}

export function requireAuth(req, res, next) {
  const jwtSecret = getJwtSecret();
  if (!jwtSecret) {
    console.error('[authMiddleware] JWT_SECRET is not configured.');
    return res.status(500).json({ error: 'Authentication service is not configured.' });
  }

  const authHeader = req.headers.authorization || req.headers['x-auth-token'];

  if (!authHeader) {
    return res.status(401).json({ error: 'Authentication required. Please sign in.' });
  }

  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : authHeader.trim();

  if (!token) {
    return res.status(401).json({ error: 'Token missing. Please sign in.' });
  }

  try {
    const decoded = jwt.verify(token, jwtSecret);
    req.user = decoded; // { id, email }
    next();
  } catch (err) {
    console.warn('[authMiddleware] Invalid or expired token:', err.message);
    return res.status(401).json({ error: 'Session expired or invalid token. Please sign in again.' });
  }
}

export default { requireAuth };
