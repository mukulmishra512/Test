const config = require('./config/env');
const { initDatabase, closePool } = require('./config/db');
const { createApp } = require('./app');

async function startServer() {
  let retries = 10;
  while (retries > 0) {
    try {
      await initDatabase();
      console.log('MySQL database initialized successfully.');
      break;
    } catch (err) {
      retries -= 1;
      console.warn(`Waiting for MySQL (${retries} retries left): ${err.message}`);
      if (retries === 0) {
        console.error('Failed to connect to MySQL after retries. Exiting.');
        process.exit(1);
      }
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
  }

  const app = createApp();
  const server = app.listen(config.port, () => {
    console.log(
      `Backend server running on port ${config.port} [env=${config.nodeEnv}, version=${config.appVersion}]`
    );
  });

  // Graceful shutdown for zero-downtime blue-green/rolling deployments
  const shutdown = async (signal) => {
    console.log(`${signal} received. Starting graceful shutdown...`);
    server.close(async () => {
      try {
        await closePool();
        console.log('Database pool closed. Shutdown complete.');
        process.exit(0);
      } catch (err) {
        console.error('Error closing database pool:', err);
        process.exit(1);
      }
    });

    setTimeout(() => {
      console.error('Forced shutdown after timeout.');
      process.exit(1);
    }, 10000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

startServer();
