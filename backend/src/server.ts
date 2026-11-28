import { createServer } from 'node:http';
import { configFromEnv, createApp } from './app.ts';

const cfg = configFromEnv();
if (!process.env.FLAKEPRINT_SESSION_SECRET) console.warn('FLAKEPRINT_SESSION_SECRET is not set: admin sign-ins will end when the service restarts');
if (cfg.oauthClientId && !cfg.admins.length) console.warn('FLAKEPRINT_ADMINS is empty: nobody can use /admin');
const app = createApp(cfg);
const port = Number(process.env.PORT ?? 8080);
const server = createServer(app.handler);
server.requestTimeout = 120_000;
server.listen(port, '0.0.0.0', () => console.log(`flakeprint backend on :${port} (db ${cfg.dbPath})`));

// Background worker: retries queued jobs; daily retention.
const tick = setInterval(() => void app.work(), 15_000);
const daily = setInterval(() => app.store.enqueue('prune', undefined, { days: cfg.retentionDays }), 24 * 3600_000);
for (const sig of ['SIGTERM', 'SIGINT'] as const)
  process.on(sig, () => {
    clearInterval(tick);
    clearInterval(daily);
    server.close(() => {
      app.close();
      process.exit(0);
    });
  });
