const express = require('express');
const config = require('../config/env');
const { pingDatabase } = require('../config/db');
const { register } = require('../middleware/metrics');

const router = express.Router();

async function readinessHandler(req, res) {
  const start = Date.now();
  try {
    const dbOk = await pingDatabase();
    const payload = {
      status: dbOk ? 'ok' : 'degraded',
      service: 'auth-backend',
      version: config.appVersion,
      environment: config.nodeEnv,
      uptimeSeconds: Math.floor(process.uptime()),
      database: dbOk ? 'connected' : 'disconnected',
      latencyMs: Date.now() - start,
      timestamp: new Date().toISOString(),
    };
    return res.status(dbOk ? 200 : 503).json(payload);
  } catch (err) {
    return res.status(503).json({
      status: 'error',
      service: 'auth-backend',
      version: config.appVersion,
      environment: config.nodeEnv,
      uptimeSeconds: Math.floor(process.uptime()),
      database: 'disconnected',
      error: config.nodeEnv === 'production' ? 'Database health check failed' : err.message,
      timestamp: new Date().toISOString(),
    });
  }
}

router.get('/health/live', (_req, res) => {
  res.status(200).json({
    status: 'alive',
    service: 'auth-backend',
    uptimeSeconds: Math.floor(process.uptime()),
  });
});

router.get('/health', readinessHandler);
router.get('/health/ready', readinessHandler);
router.get('/api/health', readinessHandler);

router.get('/metrics', async (_req, res, next) => {
  try {
    res.set('Content-Type', register.contentType);
    res.end(await register.metrics());
  } catch (err) {
    next(err);
  }
});

module.exports = router;
