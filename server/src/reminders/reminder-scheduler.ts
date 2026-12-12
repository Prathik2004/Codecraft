import { ReminderService } from './reminder.service';

export interface ReminderScheduler {
  stop(): void;
}

/**
 * Runs {@link ReminderService.runDueReminders} on a fixed interval (default every 5 minutes, so class reminders land 55-60 minutes ahead).
 * Set `REMINDERS_ENABLED=false` to turn it off, or `REMINDER_INTERVAL_MINUTES` to change the pace.
 * Runs never overlap, and the reminder log keeps several servers from sending the same email.
 */
export function startReminderScheduler(
  environment: Record<string, unknown> = process.env,
  service = new ReminderService(),
): ReminderScheduler {
  const enabled = environment.REMINDERS_ENABLED;
  if (typeof enabled === 'string' && enabled.trim().toLowerCase() === 'false') {
    console.info('Email reminders are turned off (REMINDERS_ENABLED=false)');
    return { stop: () => undefined };
  }
  if (
    !environment.CODECRAFT_GMAIL_ADDRESS ||
    !environment.CODECRAFT_GMAIL_REFRESH_TOKEN
  ) {
    console.info(
      'Email reminders are off because the Codecraft Gmail account is not configured',
    );
    return { stop: () => undefined };
  }
  const minutes = Number(environment.REMINDER_INTERVAL_MINUTES ?? 5);
  const intervalMs =
    (Number.isFinite(minutes) && minutes >= 1 ? minutes : 5) * 60_000;

  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const summary = await service.runDueReminders();
      if (
        summary.classReminders ||
        summary.invoiceReminders ||
        summary.failed
      ) {
        console.info('Email reminders sent', summary);
      }
    } catch (error) {
      console.error('Email reminder run failed', error);
    } finally {
      running = false;
    }
  };

  // Give the server a moment to finish starting before the first run.
  const first = setTimeout(() => void tick(), 30_000);
  const timer = setInterval(() => void tick(), intervalMs);
  first.unref();
  timer.unref();
  return {
    stop: () => {
      clearTimeout(first);
      clearInterval(timer);
    },
  };
}
