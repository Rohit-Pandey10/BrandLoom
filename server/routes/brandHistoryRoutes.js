import express from 'express';
import {
  handleGetBrandSessions,
  handleSaveBrandSession,
  handleSyncGuestBrands,
  handleDeleteBrandSession
} from '../controllers/brandHistoryController.js';
import { requireAuth } from '../middleware/authMiddleware.js';
import {
  brandsReadLimiter,
  brandsWriteLimiter,
  brandsSyncLimiter
} from '../middleware/rateLimitMiddleware.js';

const router = express.Router();

// All brand history routes require authentication (limiters key by verified user ID)
router.use(requireAuth);

router.get('/', brandsReadLimiter, handleGetBrandSessions);
router.post('/', brandsWriteLimiter, handleSaveBrandSession);
router.post('/sync-guest', brandsSyncLimiter, handleSyncGuestBrands);
router.delete('/:id', brandsWriteLimiter, handleDeleteBrandSession);

export default router;
