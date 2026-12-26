import nodemailer, { Transporter } from "nodemailer";
import { Mailer, MailMessage, MailSendError, MailSendResult } from "./types";

function makeMailError(
  message: string,
  opts: { fallbackEligible?: boolean; permanent?: boolean } = {},
): MailSendError {
  const err = new Error(message) as MailSendError;
  err.fallbackEligible = Boolean(opts.fallbackEligible);
  err.permanent = Boolean(opts.permanent);
  return err;
}

function isPermanentSmtpError(err: any): boolean {
  const code = Number(err?.responseCode);
  const msg = String(err?.message || "").toLowerCase();
  // 550/551/552/553/554 recipient/mailbox errors are permanent (do not burn API backup quota)
  if ([550, 551, 552, 553, 554].includes(code)) {
    return (
      msg.includes("recipient") ||
      msg.includes("user unknown") ||
      msg.includes("mailbox") ||
      msg.includes("invalid") ||
      msg.includes("no such user")
    );
  }
  return false;
}

export class BrevoSmtpMailer implements Mailer {
  readonly name = "brevo-smtp" as const;
  private transporter: Transporter;

  constructor(options: {
    host: string;
    port: number;
    user: string;
    pass: string;
  }) {
    this.transporter = nodemailer.createTransport({
      host: options.host,
      port: options.port,
      secure: options.port === 465,
      auth: {
        user: options.user,
        pass: options.pass,
      },
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 15000,
    });
  }

  async send(message: MailMessage): Promise<MailSendResult> {
    try {
      const safeFromName = message.from.name.replace(/["\\\r\n]+/g, " ").trim() || "Safora";
      const info = await this.transporter.sendMail({
        from: `"${safeFromName}" <${message.from.email}>`,
        to: message.to,
        subject: message.subject,
        text: message.text,
        html: message.html,
      });
      return {
        provider: this.name,
        providerId: info?.messageId || undefined,
      };
    } catch (err: any) {
      const msg = err?.message || "SMTP send failed";
      if (isPermanentSmtpError(err)) {
        throw makeMailError(msg, { fallbackEligible: false, permanent: true });
      }
      // Transport, timeout, socket, auth, or temporary 4xx errors can fall back to HTTPS API
      throw makeMailError(msg, { fallbackEligible: true, permanent: false });
    }
  }
}

export class BrevoApiMailer implements Mailer {
  readonly name = "brevo-api" as const;
  private readonly apiKey: string;

  constructor(apiKey: string) {
    this.apiKey = apiKey;
  }

  async send(message: MailMessage): Promise<MailSendResult> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      const response = await fetch("https://api.brevo.com/v3/smtp/email", {
        method: "POST",
        headers: {
          accept: "application/json",
          "content-type": "application/json",
          "api-key": this.apiKey,
        },
        body: JSON.stringify({
          sender: { name: message.from.name, email: message.from.email },
          to: [{ email: message.to }],
          subject: message.subject,
          textContent: message.text,
          htmlContent: message.html,
        }),
        signal: controller.signal,
      });

      const bodyText = await response.text();
      if (!response.ok) {
        const lower = bodyText.toLowerCase();
        const permanent =
          response.status === 400 &&
          (lower.includes("invalid") || lower.includes("not a valid email"));
        throw makeMailError(`Brevo API HTTP ${response.status}: ${bodyText}`, {
          permanent,
        });
      }

      let providerId: string | undefined;
      try {
        const json = JSON.parse(bodyText);
        if (typeof json?.messageId === "string") {
          providerId = json.messageId;
        }
      } catch {
        // Non-JSON response body
      }

      return { provider: this.name, providerId };
    } catch (err: any) {
      if (err?.name === "AbortError") {
        throw makeMailError("Brevo API request timed out");
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }
}

export class ConsoleMailer implements Mailer {
  readonly name = "console" as const;

  async send(message: MailMessage): Promise<MailSendResult> {
    const isProd = process.env.NODE_ENV === "production";
    const redactedSubject = isProd
      ? message.subject.replace(/\b\d{6}\b/g, "******")
      : message.subject;
    console.log(
      `[Mail:Console] To=${message.to} Subject="${redactedSubject}"`,
    );
    return {
      provider: this.name,
      providerId: `console-${Date.now()}`,
    };
  }
}
