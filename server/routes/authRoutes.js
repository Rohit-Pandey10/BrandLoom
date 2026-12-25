import express from 'express';
import {
  handleRegister,
  handleLogin,
  handleGoogleAuth,
  handleGetMe
} from '../controllers/authController.js';
import { requireAuth } from '../middleware/authMiddleware.js';
import {
  authRegisterLimiter,
  authLoginLimiter,
  authGoogleLimiter,
  authMeLimiter
} from '../middleware/rateLimitMiddleware.js';

const router = express.Router();

// Public routes (strictly rate-limited against brute force & bcrypt DoS)
router.post('/register', authRegisterLimiter, handleRegister);
router.post('/login', authLoginLimiter, handleLogin);
router.post('/google', authGoogleLimiter, handleGoogleAuth);

// Protected routes (keyed by verified user ID after requireAuth)
router.get('/me', requireAuth, authMeLimiter, handleGetMe);

export default router;
