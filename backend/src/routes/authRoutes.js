const express = require('express');
const rateLimit = require('express-rate-limit');
const { signup, login, me } = require('../controllers/authController');
const { authenticateToken } = require('../middleware/auth');
const config = require('../config/env');

const router = express.Router();

const authLimiter = rateLimit({
  windowMs: config.rateLimit.windowMs,
  max: config.rateLimit.max,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many authentication attempts, please try again later' },
  skip: () => config.nodeEnv === 'test',
});

router.post('/signup', authLimiter, signup);
router.post('/login', authLimiter, login);
router.get('/me', authenticateToken, me);

module.exports = router;
