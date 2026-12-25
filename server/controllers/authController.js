import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { OAuth2Client } from 'google-auth-library';
import dotenv from 'dotenv';
import resilientStore from '../models/resilientStore.js';

dotenv.config();

function hasJwtSecret() {
  return Boolean((process.env.JWT_SECRET || '').trim());
}

function getJwtSecret() {
  const secret = (process.env.JWT_SECRET || '').trim();
  if (!secret) {
    throw new Error('JWT_SECRET is not configured');
  }
  return secret;
}

function getGoogleClientConfig() {
  const clientId = (process.env.GOOGLE_CLIENT_ID || process.env.VITE_GOOGLE_CLIENT_ID || '').trim();
  if (!clientId) return null;
  return { clientId, client: new OAuth2Client(clientId) };
}

// Strict Gmail Regex rule
export const GMAIL_REGEX = /^[a-zA-Z0-9._%+-]+@gmail\.com$/;

const MAX_EMAIL_LENGTH = 254;
const MAX_PASSWORD_LENGTH = 128;
const MAX_DISPLAY_NAME_LENGTH = 100;
const MAX_CREDENTIAL_LENGTH = 4096;

function generateToken(user) {
  const userId = user._id || user.id;
  return jwt.sign(
    { id: String(userId), email: user.email },
    getJwtSecret(),
    { expiresIn: '14d' }
  );
}

function sanitizeUser(user) {
  return {
    id: String(user._id || user.id),
    email: user.email,
    displayName: user.displayName || user.email.split('@')[0],
    avatarUrl: user.avatarUrl || null,
    authProvider: user.authProvider || 'local'
  };
}

/**
 * POST /api/auth/register
 * Custom credentials registration (Strict @gmail.com rule)
 */
export async function handleRegister(req, res) {
  try {
    if (!hasJwtSecret()) {
      console.error('[authController] JWT_SECRET is not configured.');
      return res.status(500).json({ error: 'Authentication service is not configured.' });
    }
    const { email, password, displayName } = req.body || {};

    if (!email || typeof email !== 'string') {
      return res.status(400).json({ error: 'Email is required.' });
    }

    const cleanEmail = email.trim().toLowerCase();

    if (cleanEmail.length > MAX_EMAIL_LENGTH) {
      return res.status(400).json({ error: 'Email address is too long.' });
    }

    // Strict Domain Validation
    if (!GMAIL_REGEX.test(cleanEmail)) {
      return res.status(400).json({ error: 'Only @gmail.com addresses are permitted.' });
    }

    if (!password || typeof password !== 'string' || password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters long.' });
    }

    if (password.length > MAX_PASSWORD_LENGTH) {
      return res.status(400).json({ error: `Password must be at most ${MAX_PASSWORD_LENGTH} characters long.` });
    }

    if (displayName !== undefined && displayName !== null && (typeof displayName !== 'string' || displayName.trim().length > MAX_DISPLAY_NAME_LENGTH)) {
      return res.status(400).json({ error: `Display name must be at most ${MAX_DISPLAY_NAME_LENGTH} characters.` });
    }

    // Check if user already exists
    const existing = await resilientStore.findUserByEmail(cleanEmail);
    if (existing) {
      return res.status(400).json({ error: 'An account with this @gmail.com address already exists.' });
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    const newUser = await resilientStore.createUser({
      email: cleanEmail,
      password: hashedPassword,
      displayName: displayName?.trim() || cleanEmail.split('@')[0],
      authProvider: 'local'
    });

    const token = generateToken(newUser);
    return res.status(201).json({
      token,
      user: sanitizeUser(newUser),
      message: 'Account created successfully.'
    });
  } catch (err) {
    console.error('[authController] Register error:', err);
    return res.status(500).json({ error: 'Failed to create account.', details: err.message });
  }
}

/**
 * POST /api/auth/login
 * Custom credentials login (Strict @gmail.com rule)
 */
export async function handleLogin(req, res) {
  try {
    if (!hasJwtSecret()) {
      console.error('[authController] JWT_SECRET is not configured.');
      return res.status(500).json({ error: 'Authentication service is not configured.' });
    }
    const { email, password } = req.body || {};

    if (!email || !password || typeof email !== 'string' || typeof password !== 'string') {
      return res.status(400).json({ error: 'Email and password are required.' });
    }

    if (email.length > MAX_EMAIL_LENGTH || password.length > MAX_PASSWORD_LENGTH) {
      return res.status(400).json({ error: 'Invalid email or password length.' });
    }

    const cleanEmail = email.trim().toLowerCase();

    if (!GMAIL_REGEX.test(cleanEmail)) {
      return res.status(400).json({ error: 'Only @gmail.com addresses are permitted.' });
    }

    const user = await resilientStore.findUserByEmail(cleanEmail);
    if (!user) {
      return res.status(401).json({ error: 'Invalid credentials.' });
    }

    if (!user.password && user.authProvider === 'google') {
      return res.status(400).json({ error: 'This account was created with Google. Please use Google Sign-In.' });
    }

    const isMatch = await bcrypt.compare(password, user.password || '');
    if (!isMatch) {
      return res.status(401).json({ error: 'Invalid credentials.' });
    }

    const token = generateToken(user);
    return res.status(200).json({
      token,
      user: sanitizeUser(user),
      message: 'Logged in successfully.'
    });
  } catch (err) {
    console.error('[authController] Login error:', err);
    return res.status(500).json({ error: 'Login failed.', details: err.message });
  }
}

/**
 * POST /api/auth/google
 * Google One-Click OAuth token verification
 */
export async function handleGoogleAuth(req, res) {
  try {
    if (!hasJwtSecret()) {
      console.error('[authController] JWT_SECRET is not configured.');
      return res.status(500).json({ error: 'Authentication service is not configured.' });
    }
    const { credential } = req.body || {};

    if (!credential || typeof credential !== 'string') {
      return res.status(400).json({ error: 'Google credential token is required.' });
    }

    if (credential.length > MAX_CREDENTIAL_LENGTH) {
      return res.status(400).json({ error: 'Google credential token is invalid.' });
    }

    const googleConfig = getGoogleClientConfig();
    if (!googleConfig) {
      console.error('[authController] GOOGLE_CLIENT_ID is not configured.');
      return res.status(503).json({ error: 'Google sign-in is not configured on this server.' });
    }

    let payload = null;
    try {
      const ticket = await googleConfig.client.verifyIdToken({
        idToken: credential,
        audience: googleConfig.clientId
      });
      payload = ticket.getPayload();
    } catch (verifyErr) {
      console.warn('[authController] Google token verification error:', verifyErr.message);
      return res.status(401).json({ error: 'Google token verification failed.' });
    }

    if (!payload || !payload.email) {
      return res.status(400).json({ error: 'Could not retrieve email from Google token.' });
    }

    if (payload.email_verified === false) {
      return res.status(401).json({ error: 'Google account email is not verified.' });
    }

    const cleanEmail = payload.email.trim().toLowerCase();

    // Enforce strict @gmail.com domain rule
    if (!GMAIL_REGEX.test(cleanEmail)) {
      return res.status(400).json({ error: 'Only @gmail.com accounts are permitted.' });
    }

    let user = await resilientStore.findUserByEmail(cleanEmail);

    if (!user) {
      // Create new Google auth user
      user = await resilientStore.createUser({
        email: cleanEmail,
        googleId: payload.sub,
        displayName: payload.name || cleanEmail.split('@')[0],
        avatarUrl: payload.picture || null,
        authProvider: 'google'
      });
    } else if (!user.googleId) {
      // Link Google account to existing user
      user = await resilientStore.updateUser(user._id || user.id, {
        googleId: payload.sub,
        avatarUrl: user.avatarUrl || payload.picture
      });
    }

    const token = generateToken(user);
    return res.status(200).json({
      token,
      user: sanitizeUser(user),
      message: 'Google authentication successful.'
    });
  } catch (err) {
    console.error('[authController] Google auth error:', err);
    return res.status(500).json({ error: 'Google sign-in failed.', details: err.message });
  }
}

/**
 * GET /api/auth/me
 * Returns current authenticated user
 */
export async function handleGetMe(req, res) {
  try {
    const user = await resilientStore.findUserById(req.user.id);
    if (!user) {
      return res.status(404).json({ error: 'User not found.' });
    }
    return res.status(200).json({ user: sanitizeUser(user) });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to fetch user.', details: err.message });
  }
}
