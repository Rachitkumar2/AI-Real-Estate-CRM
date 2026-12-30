import { logger } from '../config/logger';
import { env } from '../config/env';
import { siteVisitReminderService } from './siteVisitReminder.service';

let running = false;

export function startSiteVisitReminderWorker() {
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await siteVisitReminderService.runCycle();
    } catch (error) {
      logger.error({ err: error }, 'Site visit reminder worker cycle failed');
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => { void tick(); }, env.SITE_VISIT_REMINDER_POLL_MS);
  timer.unref();
  void tick();
  return () => clearInterval(timer);
}
