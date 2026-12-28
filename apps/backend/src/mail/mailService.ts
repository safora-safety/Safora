import { db } from "../config/database";
import { SystemLogService } from "../services/systemLogService";
import {
  BrevoApiMailer,
  BrevoSmtpMailer,
  ConsoleMailer,
} from "./mailers";
import { renderMailTemplate } from "./templates";
import {
  Mailer,
  MailMessage,
  MailSendError,
  MailSendResult,
  MailTemplateName,
} from "./types";

const DAILY_EMAIL_CAP = 280;
const WARN_THRESHOLD = Math.floor(DAILY_EMAIL_CAP * 0.8); // 224
const MAX_ATTEMPTS = 3;
const OTP_TEMPLATES = new Set<string>(["verify-email", "reset-password"]);
const REDACT_VARS_TEMPLATES = new Set<string>([
  "verify-email",
  "reset-password",
  "guardian-invite",
  "staff-welcome",
]);

export interface MailConfig {
  senderEmail: string;
  senderName: string;
  smtpHost: string;
  smtpPort: number;
  smtpUser: string;
  smtpPass: string;
  apiKey: string;
}

export function getMailConfig(): MailConfig {
  const senderEmail = (
    process.env.SENDER_EMAIL ||
    process.env.EMAIL_FROM ||
    ""
  ).trim();
  const senderName = (process.env.EMAIL_FROM_NAME || "Safora").trim() || "Safora";
  const smtpHost = (
    process.env.BREVO_SMTP_HOST || "smtp-relay.brevo.com"
  ).trim();
  const parsedPort = parseInt(process.env.BREVO_SMTP_PORT || "587", 10);
  const smtpPort = Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 587;
  const smtpUser = (process.env.BREVO_SMTP_USER || "").trim();
  const smtpPass = (process.env.BREVO_SMTP_PASS || "").trim();
  const apiKey = (process.env.BREVO_API_KEY || "").trim();

  return {
    senderEmail,
    senderName,
    smtpHost,
    smtpPort,
    smtpUser,
    smtpPass,
    apiKey,
  };
}

export class MailService {
  private static primaryMailer: Mailer | null = null;
  private static backupMailer: Mailer | null = null;
  private static configuredKey = "";
  private static workerTimer: NodeJS.Timeout | null = null;
  private static workerActive = false;
  private static isProcessing = false;
  private static pendingImmediateDrain = false;
  private static isShuttingDown = false;
  private static currentProcessingPromise: Promise<any> | null = null;
  private static lastCapWarnDay = "";
  private static dbErrorBackoffMs = 30_000;

  private static scheduleDrain(delayMs: number): void {
    if (this.isShuttingDown || !this.workerActive) return;
    const clampedDelay = Math.max(250, delayMs);
    if (this.workerTimer) {
      clearTimeout(this.workerTimer);
      this.workerTimer = null;
    }
    this.workerTimer = setTimeout(() => {
      this.workerTimer = null;
      this.processOutbox().catch((err) => {
        console.warn("[Mail] Outbox worker tick error:", err?.message || err);
      });
    }, clampedDelay);
    this.workerTimer.unref();
  }

  /** Override mailers in unit tests. Pass null to reset to env-based config. */
  static setMailersForTest(primary: Mailer | null, backup: Mailer | null = null): void {
    this.primaryMailer = primary;
    this.backupMailer = backup;
    this.configuredKey = primary ? "__test__" : "";
  }

  private static ensureMailers(): {
    primary: Mailer;
    backup: Mailer | null;
    senderEmail: string;
    senderName: string;
  } {
    const cfg = getMailConfig();
    if (this.configuredKey === "__test__" && this.primaryMailer) {
      return {
        primary: this.primaryMailer,
        backup: this.backupMailer,
        senderEmail: cfg.senderEmail || "no-reply@safora.local",
        senderName: cfg.senderName,
      };
    }

    const key = [
      cfg.smtpHost,
      cfg.smtpPort,
      cfg.smtpUser,
      cfg.smtpPass ? "1" : "0",
      cfg.apiKey ? "1" : "0",
      cfg.senderEmail,
    ].join("|");

    if (this.configuredKey !== key || !this.primaryMailer) {
      const hasSmtp = Boolean(cfg.smtpUser && cfg.smtpPass && cfg.senderEmail);
      const hasApi = Boolean(cfg.apiKey && cfg.senderEmail);

      if (hasSmtp) {
        this.primaryMailer = new BrevoSmtpMailer({
          host: cfg.smtpHost,
          port: cfg.smtpPort,
          user: cfg.smtpUser,
          pass: cfg.smtpPass,
        });
        this.backupMailer = hasApi ? new BrevoApiMailer(cfg.apiKey) : null;
      } else if (hasApi) {
        this.primaryMailer = new BrevoApiMailer(cfg.apiKey);
        this.backupMailer = null;
      } else {
        if (process.env.NODE_ENV === "production") {
          console.error(
            "[Mail] CRITICAL: Brevo SMTP/API credentials or SENDER_EMAIL missing in production; falling back to ConsoleMailer (no emails will be delivered!).",
          );
          SystemLogService.recordLog(
            "ERROR",
            "mail.config",
            "Brevo credentials or SENDER_EMAIL missing in production; ConsoleMailer active.",
          );
        }
        this.primaryMailer = new ConsoleMailer();
        this.backupMailer = null;
      }
      this.configuredKey = key;
    }

    return {
      primary: this.primaryMailer,
      backup: this.backupMailer,
      senderEmail: cfg.senderEmail || "no-reply@safora.local",
      senderName: cfg.senderName,
    };
  }

  static async sendWithFallback(message: MailMessage): Promise<MailSendResult> {
    const { primary, backup } = this.ensureMailers();
    try {
      return await primary.send(message);
    } catch (err: any) {
      const mailErr = err as MailSendError;
      if (backup && mailErr.fallbackEligible && !mailErr.permanent) {
        console.warn(
          `[Mail] Primary mailer (${primary.name}) failed (${mailErr.message}); falling back to ${backup.name}`,
        );
        return await backup.send(message);
      }
      throw err;
    }
  }

  static async getSentTodayUtc(): Promise<number> {
    const res = await db.query(
      `SELECT COUNT(*)::int AS count
       FROM email_outbox
       WHERE status = 'sent'
         AND sent_at >= date_trunc('day', NOW() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';`,
    );
    return parseInt(String(res.rows[0]?.count ?? 0), 10) || 0;
  }

  static async getQuotaStatus(): Promise<{
    sentTodayUtc: number;
    dailyCap: number;
    warnThreshold: number;
    warningActive: boolean;
    capReached: boolean;
    queuedCount: number;
  }> {
    const [sentTodayUtc, queuedRes] = await Promise.all([
      this.getSentTodayUtc(),
      db.query(
        `SELECT COUNT(*)::int AS count FROM email_outbox WHERE status = 'queued';`,
      ),
    ]);
    const queuedCount = parseInt(String(queuedRes.rows[0]?.count ?? 0), 10) || 0;
    return {
      sentTodayUtc,
      dailyCap: DAILY_EMAIL_CAP,
      warnThreshold: WARN_THRESHOLD,
      warningActive: sentTodayUtc >= WARN_THRESHOLD,
      capReached: sentTodayUtc >= DAILY_EMAIL_CAP,
      queuedCount,
    };
  }

  static async enqueue(
    template: MailTemplateName,
    toEmail: string,
    vars: Record<string, unknown>,
    priority: 1 | 2 | 3 | 4 = 2,
    options: { skipImmediateDrain?: boolean; skipBounceCheck?: boolean } = {},
  ): Promise<{ id: number | null; status: "queued" | "skipped" }> {
    const email = toEmail.toLowerCase().trim();
    if (!email) {
      return { id: null, status: "skipped" };
    }

    if (!options.skipBounceCheck) {
      try {
        const bounceRes = await db.query(
          `SELECT email_bounced_at FROM users WHERE email = $1 LIMIT 1;`,
          [email],
        );
        if (bounceRes.rows[0]?.email_bounced_at) {
          const safeVars = REDACT_VARS_TEMPLATES.has(template) ? {} : vars;
          const skipRes = await db.query(
            `INSERT INTO email_outbox (to_email, template, vars, priority, status, last_error)
             VALUES ($1, $2, $3::jsonb, $4, 'skipped', 'Skipped: recipient marked bounced/complained')
             RETURNING id;`,
            [email, template, JSON.stringify(safeVars), priority],
          );
          return {
            id: skipRes.rows[0]?.id ? Number(skipRes.rows[0].id) : null,
            status: "skipped",
          };
        }
      } catch (err) {
        console.warn("[Mail] Bounce check warning (continuing enqueue):", err);
      }
    }

    const res = await db.query(
      `INSERT INTO email_outbox (to_email, template, vars, priority, status)
       VALUES ($1, $2, $3::jsonb, $4, 'queued')
       RETURNING id;`,
      [email, template, JSON.stringify(vars), priority],
    );
    const id = res.rows[0]?.id ? Number(res.rows[0].id) : null;

    // Event-driven drain: wake the outbox worker immediately (P1) or shortly after enqueue
    // so zero DB polling runs when the outbox is empty.
    if (!options.skipImmediateDrain) {
      if (priority === 1) {
        if (this.isProcessing) {
          this.pendingImmediateDrain = true;
        } else {
          setImmediate(() => {
            this.processOutbox().catch((err) => {
              console.warn(
                "[Mail] Immediate outbox drain failed:",
                err?.message || err,
              );
            });
          });
        }
      } else if (this.isProcessing) {
        this.pendingImmediateDrain = true;
      } else {
        this.scheduleDrain(1000);
      }
    }

    return { id, status: "queued" };
  }

  static async processOutbox(batchSize = 10): Promise<{
    processed: number;
    sent: number;
    failed: number;
    deferredByCap: boolean;
  }> {
    if (this.isProcessing) {
      return { processed: 0, sent: 0, failed: 0, deferredByCap: false };
    }
    this.isProcessing = true;

    let processed = 0;
    let sent = 0;
    let failed = 0;
    let deferredByCap = false;
    let nextWakeDelayMs: number | null = null;

    const runPromise = (async () => {
      try {
        const sentToday = await this.getSentTodayUtc();
        const todayKey = new Date().toISOString().slice(0, 10);

        if (sentToday >= WARN_THRESHOLD && this.lastCapWarnDay !== todayKey) {
          this.lastCapWarnDay = todayKey;
          const msg = `Daily email usage reached ${sentToday}/${DAILY_EMAIL_CAP} (${Math.round((sentToday / DAILY_EMAIL_CAP) * 100)}%).`;
          console.warn(`[Mail] ${msg}`);
          SystemLogService.recordLog("WARN", "mail.daily_cap", msg);
        }

        if (sentToday >= DAILY_EMAIL_CAP) {
          this.dbErrorBackoffMs = 30_000;
          // Wait until next UTC midnight + 5s before waking Postgres again
          const now = new Date();
          const nextMidnightUtc = Date.UTC(
            now.getUTCFullYear(),
            now.getUTCMonth(),
            now.getUTCDate() + 1,
            0,
            0,
            5,
          );
          nextWakeDelayMs = Math.max(60_000, nextMidnightUtc - now.getTime());
          return { processed: 0, sent: 0, failed: 0, deferredByCap: true };
        }

        const remaining = Math.max(0, DAILY_EMAIL_CAP - sentToday);
        const limit = Math.min(batchSize, remaining);
        const { senderEmail, senderName } = this.ensureMailers();

        const client = await db.connect();
        let rows: Array<{
          id: number;
          to_email: string;
          template: MailTemplateName;
          vars: Record<string, unknown>;
          priority: number;
          attempts: number;
          created_at?: Date | string;
        }> = [];

        try {
          await client.query("BEGIN");
          const claimRes = await client.query(
            `SELECT id, to_email, template, vars, priority, attempts, created_at
             FROM email_outbox
             WHERE status = 'queued'
               AND scheduled_at <= NOW()
             ORDER BY priority ASC, scheduled_at ASC, id ASC
             LIMIT $1
             FOR UPDATE SKIP LOCKED;`,
            [limit],
          );
          rows = claimRes.rows;
          // Bump scheduled_at slightly as a lease so another worker instance won't double-claim
          if (rows.length > 0) {
            const ids = rows.map((r) => r.id);
            await client.query(
              `UPDATE email_outbox
               SET scheduled_at = NOW() + INTERVAL '2 minutes'
               WHERE id = ANY($1::bigint[]);`,
              [ids],
            );
          }
          await client.query("COMMIT");
        } catch (err) {
          await client.query("ROLLBACK").catch(() => {});
          throw err;
        } finally {
          client.release();
        }

        for (const row of rows) {
          processed++;
          const isOtp = OTP_TEMPLATES.has(row.template);
          const shouldRedactVars = REDACT_VARS_TEMPLATES.has(row.template);
          const nextAttempts = (Number(row.attempts) || 0) + 1;

          // Never send expired OTP emails (or leave plaintext OTP codes sitting in outbox)
          if (isOtp && row.created_at) {
            const ageMs = Date.now() - new Date(row.created_at).getTime();
            if (Number.isFinite(ageMs) && ageMs > 10 * 60 * 1000) {
              await db.query(
                `UPDATE email_outbox
                 SET status = 'skipped',
                     attempts = $1,
                     last_error = 'Skipped: OTP expired before dispatch',
                     vars = '{}'::jsonb
                 WHERE id = $2;`,
                [nextAttempts, row.id],
              );
              continue;
            }
          }

          try {
            const rendered = renderMailTemplate(row.template, row.vars || {});
            const result = await this.sendWithFallback({
              from: { name: senderName, email: senderEmail },
              to: row.to_email,
              subject: rendered.subject,
              text: rendered.text,
              html: rendered.html,
            });

            const nextStatus =
              result.provider === "console" &&
              process.env.NODE_ENV === "production"
                ? "failed"
                : "sent";

            await db.query(
              `UPDATE email_outbox
               SET status = $1::varchar,
                   attempts = $2,
                   provider_id = $3,
                   sent_at = CASE WHEN $1::text = 'sent' THEN NOW() ELSE sent_at END,
                   last_error = CASE WHEN $1::text = 'failed' THEN 'ConsoleMailer fallback active in production' ELSE NULL END,
                   vars = CASE WHEN $4 THEN '{}'::jsonb ELSE vars END
               WHERE id = $5;`,
              [nextStatus, nextAttempts, result.providerId || null, shouldRedactVars, row.id],
            );
            if (nextStatus === "sent") sent++;
            else failed++;
          } catch (err: any) {
            const mailErr = err as MailSendError;
            const errorMsg = String(mailErr?.message || "Email send failed").slice(
              0,
              500,
            );
            const permanent = Boolean(mailErr?.permanent);
            const shouldFail = permanent || nextAttempts >= MAX_ATTEMPTS;

            if (shouldFail) {
              await db.query(
                `UPDATE email_outbox
                 SET status = 'failed',
                     attempts = $1,
                     last_error = $2,
                     vars = CASE WHEN $3 THEN '{}'::jsonb ELSE vars END
                 WHERE id = $4;`,
                [nextAttempts, errorMsg, shouldRedactVars, row.id],
              );
              failed++;
            } else {
              // Exponential backoff between retries (30s, 120s)
              const delaySec = 30 * Math.pow(4, Math.max(0, nextAttempts - 1));
              const retryDelayMs = delaySec * 1000;
              if (nextWakeDelayMs === null || retryDelayMs < nextWakeDelayMs) {
                nextWakeDelayMs = retryDelayMs;
              }
              await db.query(
                `UPDATE email_outbox
                 SET attempts = $1,
                     last_error = $2,
                     scheduled_at = NOW() + make_interval(secs => $3)
                 WHERE id = $4;`,
                [nextAttempts, errorMsg, delaySec, row.id],
              );
            }
          }
        }

        // If batch hit limit, more queued rows may remain — schedule quick follow-up drain
        if (rows.length >= limit) {
          nextWakeDelayMs = 1000;
        }

        this.dbErrorBackoffMs = 30_000;
        return { processed, sent, failed, deferredByCap };
      } catch (err) {
        nextWakeDelayMs = this.dbErrorBackoffMs;
        this.dbErrorBackoffMs = Math.min(this.dbErrorBackoffMs * 2, 15 * 60 * 1000);
        throw err;
      } finally {
        this.isProcessing = false;
        this.currentProcessingPromise = null;
        if (this.pendingImmediateDrain && !this.isShuttingDown) {
          this.pendingImmediateDrain = false;
          setImmediate(() => {
            this.processOutbox().catch((err) => {
              console.warn(
                "[Mail] Follow-up immediate outbox drain failed:",
                err?.message || err,
              );
            });
          });
        } else if (nextWakeDelayMs !== null && !this.isShuttingDown) {
          this.scheduleDrain(nextWakeDelayMs);
        }
      }
    })();

    this.currentProcessingPromise = runPromise;
    return runPromise;
  }

  static async waitForIdle(): Promise<void> {
    if (this.currentProcessingPromise) {
      await this.currentProcessingPromise.catch(() => {});
    }
  }

  static startWorker(_intervalMs = 15000): void {
    this.isShuttingDown = false;
    this.workerActive = true;
    // Run a single startup check for any leftover queued emails, then sleep with ZERO DB polling
    // until enqueue() or a scheduled retry wakes the worker.
    setImmediate(() => {
      if (this.isShuttingDown || !this.workerActive) return;
      this.processOutbox().catch((err) => {
        console.warn("[Mail] Startup outbox drain error:", err?.message || err);
      });
    });
  }

  static stopWorker(): void {
    this.isShuttingDown = true;
    this.workerActive = false;
    this.pendingImmediateDrain = false;
    if (this.workerTimer) {
      clearTimeout(this.workerTimer);
      this.workerTimer = null;
    }
  }
}
