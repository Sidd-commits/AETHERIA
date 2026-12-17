import path from 'node:path';
import { pathToFileURL } from 'node:url';
import express from 'express';
import cors from 'cors';
import { env } from './config/env.js';
import { securityHeaders, rateLimiter, errorHandler } from './middleware/security.js';
import { healthRouter } from './routes/health.js';
import { aiRouter } from './routes/ai.js';
import { worldgenRouter } from './routes/worldgen.js';
import { presetsRouter } from './routes/presets.js';

export function createApp() {
  const app = express();

  // Trust proxy only when deployed behind a verified reverse proxy (Vercel / Nginx)
  app.set('trust proxy', process.env.VERCEL || process.env.TRUST_PROXY === 'true' ? 1 : false);

  // Security headers & body parsing
  app.use(securityHeaders);
  app.use(express.json({ limit: '100kb' })); // Restrict payload size against memory exhaustion

  // CORS config (stateless JSON API - no cross-origin credentials required)
  const allowedOrigins = new Set(env.FRONTEND_ORIGIN.split(',').map((o) => o.trim()).filter(Boolean));
  if (process.env.VERCEL_URL) {
    allowedOrigins.add(`https://${process.env.VERCEL_URL}`);
  }
  if (process.env.VERCEL_BRANCH_URL) {
    allowedOrigins.add(`https://${process.env.VERCEL_BRANCH_URL}`);
  }
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) {
    allowedOrigins.add(`https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`);
  }

  app.use(
    cors({
      origin: (origin, callback) => {
        // Allow requests with no origin (same-origin, curl, server-to-server)
        const currentEnv = process.env.NODE_ENV || env.NODE_ENV;
        if (!origin || allowedOrigins.has(origin) || currentEnv !== 'production') {
          return callback(null, true);
        }
        return callback(null, false);
      },
      credentials: false,
      methods: ['GET', 'POST', 'OPTIONS']
    })
  );

  // Rate limiting
  app.use(rateLimiter);

  // Routes
  app.use('/health', healthRouter);
  app.use('/api/health', healthRouter);
  app.use('/api/ai', aiRouter);
  app.use('/api/worldgen', worldgenRouter);
  app.use('/api/presets', presetsRouter);

  // 404 handler
  app.use((_req, res) => {
    res.status(404).json({ error: 'Endpoint Not Found' });
  });

  // Global error handler
  app.use(errorHandler);

  return app;
}

const isTestEnv = process.env.NODE_ENV === 'test';
const isServerless = Boolean(process.env.VERCEL);
const isDirectExecution =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

// Start standalone HTTP server only when executed directly (tsx/node CLI), never when imported by tests or serverless adapters
if (!isTestEnv && !isServerless && isDirectExecution) {
  const app = createApp();
  app.listen(env.PORT, () => {
    console.log(`🌌 AETHERIA Backend service running on http://localhost:${env.PORT}`);
    console.log(`🔒 Security standards active: CORS whitelist, rate limiting, no-eval command validation`);
  });
}
