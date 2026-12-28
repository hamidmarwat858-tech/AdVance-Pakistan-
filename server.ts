import 'dotenv/config';
import express from 'express';
import helmet from 'helmet';
import fs from 'node:fs';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { APP_NAME, PORT } from './server/config.ts';
import { initDatabase } from './server/db/store.ts';
import { authRouter } from './server/routes/authRoutes.ts';
import { developerRouter } from './server/routes/developerRoutes.ts';
import { schoolRouter } from './server/routes/schoolRoutes.ts';
import { publicRouter } from './server/routes/publicRoutes.ts';
import { initBackgroundQueue } from './server/services/queue.ts';
import { startBackgroundScheduler } from './server/services/scheduler.ts';

async function bootstrap() {
  const dbStatus = await initDatabase();
  const queueStatus = await initBackgroundQueue();
  startBackgroundScheduler(queueStatus.mode);
  console.log(`[${APP_NAME}] Database initialized (${dbStatus.backend}): ${dbStatus.message}`);
  console.log(`[${APP_NAME}] Queue mode (${queueStatus.mode}): ${queueStatus.message}`);

  const app = express();
  app.set('trust proxy', 1);

  // Helmet HTTP security headers with tested CSP (frameguard disabled / frame-ancestors * so AI Studio preview iframe works)
  app.use(
    helmet({
      frameguard: false,
      crossOriginEmbedderPolicy: false,
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      contentSecurityPolicy: {
        useDefaults: false,
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'", "'unsafe-inline'"],
          styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
          fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
          imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
          mediaSrc: ["'self'", 'blob:', 'data:'],
          connectSrc: ["'self'", 'https:', 'wss:', 'ws:'],
          objectSrc: ["'none'"],
          baseUri: ["'self'"],
          formAction: ["'self'"],
          frameAncestors: ['*'],
        },
      },
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    })
  );
  app.use((_req, res, next) => {
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
    next();
  });

  app.use(express.json({ limit: '4mb' }));
  app.use(express.urlencoded({ extended: true, limit: '4mb' }));

  // Mount API routes
  app.use('/api', authRouter);
  app.use('/api/developer', developerRouter);
  app.use('/api/school', schoolRouter);
  app.use('/api/public', publicRouter);

  // Health check endpoint
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', app: APP_NAME, database: dbStatus.backend });
  });

  // Unknown API routes return clean JSON 404
  app.use('/api/*', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Global error handler (no stack leaks)
  app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error('[Server Error]', err.message);
    res.status(500).json({ error: 'An internal server error occurred.' });
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[${APP_NAME}] Server listening on http://localhost:${PORT}`);
  });
}

bootstrap().catch((err) => {
  console.error('[Bootstrap Error]', err);
  process.exit(1);
});
