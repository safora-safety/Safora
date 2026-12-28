export type MailTemplateName =
  | "verify-email"
  | "welcome"
  | "reset-password"
  | "password-changed"
  | "email-changed"
  | "account-deleted"
  | "account-deletion-requested"
  | "account-deletion-cancelled"
  | "account-suspended"
  | "account-reactivated"
  | "role-updated"
  | "staff-welcome"
  | "guardian-invite"
  | "guardian-accepted"
  | "guardian-declined"
  | "sos-escalation-notice"
  | "new-device-login";

export interface MailMessage {
  from: { name: string; email: string };
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface MailSendResult {
  provider: "brevo-smtp" | "brevo-api" | "console";
  providerId?: string;
}

export interface MailSendError extends Error {
  /** True when the error is a transport/auth/timeout failure eligible for HTTPS API fallback */
  fallbackEligible?: boolean;
  /** True when the error is permanent (e.g. invalid recipient address) and should not be retried */
  permanent?: boolean;
}

export interface Mailer {
  readonly name: "brevo-smtp" | "brevo-api" | "console";
  send(message: MailMessage): Promise<MailSendResult>;
}
