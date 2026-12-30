import { createApp } from './app';
import { env } from './config/env';
import { logger } from './config/logger';
import { startSiteVisitReminderWorker } from './services/siteVisitReminder.worker';
import { startGmailInboundWorker } from './services/gmailInbound.service';

const app = createApp();
const stopReminderWorker = env.SITE_VISIT_REMINDERS_ENABLED ? startSiteVisitReminderWorker() : undefined;
const stopGmailWorker = env.GMAIL_SYNC_LABEL ? startGmailInboundWorker() : undefined;

const server = app.listen(env.PORT, () => {
  logger.info(
    `Server running in ${env.NODE_ENV} mode on http://localhost:${env.PORT}/api/${env.API_VERSION}`
  );
});

const shutdown = (signal: string): void => {
  logger.info(`${signal} received. Shutting down gracefully...`);
  stopReminderWorker?.();
  stopGmailWorker?.();
  server.close(() => {
    logger.info('HTTP server closed.');
    process.exit(0);
  });
};

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
