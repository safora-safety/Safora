import { MailTemplateName } from "./types";

type EmailTone = "brand" | "success" | "warning" | "danger";

const TONE_STYLES: Record<
  EmailTone,
  { accent: string; badgeBg: string; badgeText: string; calloutBg: string; calloutBorder: string; calloutText: string }
> = {
  brand: {
    accent: "#0d9488",
    badgeBg: "#ccfbf1",
    badgeText: "#115e59",
    calloutBg: "#f0fdfa",
    calloutBorder: "#99f6e4",
    calloutText: "#134e4a",
  },
  success: {
    accent: "#059669",
    badgeBg: "#d1fae5",
    badgeText: "#065f46",
    calloutBg: "#ecfdf5",
    calloutBorder: "#a7f3d0",
    calloutText: "#064e3b",
  },
  warning: {
    accent: "#d97706",
    badgeBg: "#fef3c7",
    badgeText: "#92400e",
    calloutBg: "#fffbeb",
    calloutBorder: "#fcd34d",
    calloutText: "#78350f",
  },
  danger: {
    accent: "#dc2626",
    badgeBg: "#fee2e2",
    badgeText: "#991b1b",
    calloutBg: "#fef2f2",
    calloutBorder: "#fca5a5",
    calloutText: "#7f1d1d",
  },
};

const SAFETY_FOOTER_TEXT =
  "Safora does not replace calling 112. Call 112 first in an emergency.";

function sanitizePlainText(value: unknown, maxLen = 200): string {
  return String(value ?? "")
    .replace(/[\r\n\x00-\x1f\x7f]+/g, " ")
    .trim()
    .slice(0, maxLen);
}

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatDateReadable(value: unknown): string {
  const raw = String(value ?? "").trim();
  if (!raw) return sanitizePlainText(new Date().toISOString(), 64);
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return sanitizePlainText(raw, 64);
  return `${parsed.toUTCString()}`;
}

function renderCodeCard(code: string, label: string): string {
  return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:20px 0;">
    <tr>
      <td align="center" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:18px 16px;">
        <div style="font-size:11px;font-weight:700;letter-spacing:1.2px;text-transform:uppercase;color:#64748b;margin-bottom:6px;">${escapeHtml(label)}</div>
        <div style="font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:32px;font-weight:800;letter-spacing:8px;color:#0f172a;line-height:1.2;">${escapeHtml(code)}</div>
      </td>
    </tr>
  </table>`;
}

function renderCallout(textHtml: string, tone: EmailTone): string {
  const s = TONE_STYLES[tone];
  return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:16px 0;">
    <tr>
      <td style="background:${s.calloutBg};border-left:4px solid ${s.accent};border-top:1px solid ${s.calloutBorder};border-right:1px solid ${s.calloutBorder};border-bottom:1px solid ${s.calloutBorder};border-radius:0 8px 8px 0;padding:12px 14px;font-size:13px;line-height:1.5;color:${s.calloutText};">
        ${textHtml}
      </td>
    </tr>
  </table>`;
}

function renderDetailRows(rows: Array<{ label: string; value: string }>): string {
  const trs = rows
    .filter((r) => Boolean(r.value))
    .map(
      (r, idx) => `<tr>
        <td style="padding:8px 12px;font-size:12px;font-weight:600;color:#64748b;border-top:${idx === 0 ? "none" : "1px solid #e2e8f0"};width:130px;vertical-align:top;">${escapeHtml(r.label)}</td>
        <td style="padding:8px 12px;font-size:13px;color:#0f172a;border-top:${idx === 0 ? "none" : "1px solid #e2e8f0"};vertical-align:top;word-break:break-word;">${escapeHtml(r.value)}</td>
      </tr>`,
    )
    .join("");
  return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:16px 0;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;border-collapse:separate;">
    ${trs}
  </table>`;
}

function renderBulletList(items: string[], heading?: string): string {
  const lis = items
    .map(
      (item) =>
        `<li style="margin:0 0 6px;font-size:14px;line-height:1.5;color:#334155;">${escapeHtml(item)}</li>`,
    )
    .join("");
  return `${heading ? `<p style="margin:14px 0 6px;font-size:13px;font-weight:700;color:#0f172a;">${escapeHtml(heading)}</p>` : ""}
    <ul style="margin:0 0 12px;padding-left:20px;">${lis}</ul>`;
}

function getBrandLogoUrl(): string {
  const raw = (
    process.env.BRAND_LOGO_URL || "https://safora-admin.onrender.com/favicon.png"
  ).trim();
  return raw.startsWith("https://") || raw.startsWith("http://")
    ? raw
    : "https://safora-admin.onrender.com/favicon.png";
}

function wrapHtml(
  title: string,
  bodyHtml: string,
  options: {
    tone?: EmailTone;
    badge?: string;
    preheader?: string;
  } = {},
): string {
  const tone = options.tone || "brand";
  const s = TONE_STYLES[tone];
  const preheader = options.preheader ? escapeHtml(options.preheader) : escapeHtml(title);
  const badgeHtml = options.badge
    ? `<span style="display:inline-block;padding:4px 10px;border-radius:999px;background:${s.badgeBg};color:${s.badgeText};font-size:11px;font-weight:700;letter-spacing:0.6px;text-transform:uppercase;margin-bottom:12px;">${escapeHtml(options.badge)}</span>`
    : "";

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <meta http-equiv="X-UA-Compatible" content="IE=edge" />
  <title>${escapeHtml(title)}</title>
</head>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:system-ui,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased;color:#0f172a;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">${preheader}</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#f1f5f9;padding:28px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;background:#ffffff;border:1px solid #e2e8f0;border-radius:14px;overflow:hidden;border-collapse:separate;">
          <!-- Brand Header -->
          <tr>
            <td style="background:#0f172a;padding:18px 24px;border-bottom:3px solid ${s.accent};">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                <tr>
                  <td style="vertical-align:middle;">
                    <table role="presentation" cellspacing="0" cellpadding="0" border="0">
                      <tr>
                        <td style="width:36px;height:36px;vertical-align:middle;">
                          <img src="${escapeHtml(getBrandLogoUrl())}" width="36" height="36" alt="Safora" style="display:block;width:36px;height:36px;border-radius:9px;border:1px solid rgba(255,255,255,0.12);outline:none;text-decoration:none;background:#070a11;" />
                        </td>
                        <td style="padding-left:10px;vertical-align:middle;">
                          <div style="font-size:16px;font-weight:800;letter-spacing:1.4px;color:#ffffff;line-height:1.1;">SAFORA</div>
                          <div style="font-size:11px;color:#94a3b8;line-height:1.2;margin-top:1px;">Personal Safety &amp; Guardian Network</div>
                        </td>
                      </tr>
                    </table>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <!-- Main Body -->
          <tr>
            <td style="padding:26px 24px 20px;">
              ${badgeHtml}
              <h1 style="margin:0 0 14px;font-size:21px;font-weight:700;color:#0f172a;line-height:1.3;">${escapeHtml(title)}</h1>
              ${bodyHtml}
            </td>
          </tr>
          <!-- Safety Disclaimer Footer -->
          <tr>
            <td style="padding:16px 24px 22px;background:#f8fafc;border-top:1px solid #e2e8f0;">
              <p style="margin:0 0 8px;font-size:12px;line-height:1.5;color:#475569;">
                <strong style="color:#0f172a;">Emergency Reminder:</strong> ${escapeHtml(SAFETY_FOOTER_TEXT)}
              </p>
              <p style="margin:0;font-size:11px;line-height:1.5;color:#94a3b8;">
                This is an automated security notification from Safora. Please do not reply directly to this email.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export function renderMailTemplate(
  template: MailTemplateName,
  vars: Record<string, unknown>,
): { subject: string; text: string; html: string } {
  const name = sanitizePlainText(vars.name || "there", 100) || "there";
  const safeName = escapeHtml(name);

  switch (template) {
    case "verify-email": {
      const code = sanitizePlainText(vars.code || "", 12);
      const isWelcome = Boolean(vars.isWelcome);
      const subject = `Your Safora code: ${code}`;
      const greeting = isWelcome
        ? `Hi ${name}, welcome to Safora. Please verify your email address using the code below.`
        : `Hi ${name}, use the code below to verify your email address for Safora.`;
      const text = [
        greeting,
        "",
        `Verification code: ${code}`,
        "",
        "This code expires in 10 minutes. If you do not see future emails, check your spam folder.",
        "If you did not request this, you can safely ignore this email.",
        "",
        SAFETY_FOOTER_TEXT,
      ].join("\n");
      const html = wrapHtml(
        isWelcome ? "Welcome to Safora — Verify your email" : "Verify your email address",
        `<p style="margin:0 0 8px;font-size:14px;line-height:1.6;color:#334155;">${escapeHtml(greeting)}</p>
         ${renderCodeCard(code, "Verification Code")}
         ${renderCallout("This code expires in <strong>10 minutes</strong>. If you don&rsquo;t see future Safora emails, please check your spam or promotions folder.", "brand")}
         <p style="margin:12px 0 0;font-size:13px;line-height:1.5;color:#64748b;">If you did not request this email, you can safely ignore it.</p>`,
        {
          tone: "brand",
          badge: "Email Verification",
          preheader: `Your Safora verification code is ${code}. Expires in 10 minutes.`,
        },
      );
      return { subject, text, html };
    }

    case "welcome": {
      const subject = "Welcome to Safora — Your account is verified";
      const text = [
        `Hi ${name},`,
        "",
        "Your email address is verified and your Safora account is ready to use.",
        "",
        "Recommended first steps:",
        "- Add at least one trusted Safety Guardian in Profile -> Trusted Contacts",
        "- Run a test drill so you know how emergency alerts behave",
        "- Review your privacy consents and optional medical card details",
        "- Try a Safe Walk to share live route progress with accepted guardians",
        "",
        SAFETY_FOOTER_TEXT,
      ].join("\n");
      const html = wrapHtml(
        "You’re all set on Safora",
        `<p style="margin:0 0 12px;font-size:14px;line-height:1.6;color:#334155;">Hi ${safeName}, your email address has been verified and your Safora account is active.</p>
         ${renderBulletList(
           [
             "Add trusted Safety Guardians from Profile → Trusted Contacts",
             "Run a quick test drill to verify guardian delivery before you need it",
             "Review your privacy consents and optional encrypted medical card",
             "Start a Safe Walk anytime to share live progress with accepted guardians",
           ],
           "Recommended next steps",
         )}
         ${renderCallout("Only guardians who explicitly verify their email and accept your invite can see your live location or SOS alerts.", "success")}`,
        {
          tone: "success",
          badge: "Account Verified",
          preheader: "Your Safora email is verified. Here are a few quick setup tips.",
        },
      );
      return { subject, text, html };
    }

    case "reset-password": {
      const code = sanitizePlainText(vars.code || "", 12);
      const subject = `Your Safora reset code: ${code}`;
      const text = [
        `Hi ${name},`,
        "",
        `Use this 6-digit code to reset your Safora password: ${code}`,
        "",
        "This code expires in 10 minutes. If you did not request a password reset, ignore this email — your password has not changed.",
        "If you do not see future emails, check your spam folder.",
        "",
        SAFETY_FOOTER_TEXT,
      ].join("\n");
      const html = wrapHtml(
        "Reset your Safora password",
        `<p style="margin:0 0 8px;font-size:14px;line-height:1.6;color:#334155;">Hi ${safeName}, enter the 6-digit code below in the Safora app to choose a new password.</p>
         ${renderCodeCard(code, "Password Reset Code")}
         ${renderCallout("This code expires in <strong>10 minutes</strong>. Never share this code with anyone — Safora staff will never ask for it.", "warning")}
         <p style="margin:12px 0 0;font-size:13px;line-height:1.5;color:#64748b;">Ignore this email if you did not request a reset — your current password has not changed.</p>`,
        {
          tone: "warning",
          badge: "Security Request",
          preheader: `Your Safora password reset code is ${code}. Expires in 10 minutes.`,
        },
      );
      return { subject, text, html };
    }

    case "password-changed": {
      const timestamp = formatDateReadable(vars.changedAt || new Date().toISOString());
      const deviceHint = sanitizePlainText(vars.deviceHint || "Unknown device", 200);
      const subject = "Your Safora password was changed";
      const text = [
        `Hi ${name},`,
        "",
        `Your Safora account password was changed on ${timestamp}.`,
        `Device hint: ${deviceHint}`,
        "",
        "For your security, all other active sessions have been signed out.",
        "If this was not you, reset your password immediately from the Safora app.",
        "",
        SAFETY_FOOTER_TEXT,
      ].join("\n");
      const html = wrapHtml(
        "Password changed",
        `<p style="margin:0 0 12px;font-size:14px;line-height:1.6;color:#334155;">Hi ${safeName}, your Safora account password was updated successfully.</p>
         ${renderDetailRows([
           { label: "Changed at", value: timestamp },
           { label: "Device", value: deviceHint },
         ])}
         <p style="margin:0 0 10px;font-size:14px;line-height:1.5;color:#334155;">For your protection, all other active sessions have been <strong>signed out</strong>.</p>
         ${renderCallout("<strong>Wasn&rsquo;t you?</strong> Reset your password immediately from the Safora app and review your trusted contacts.", "danger")}`,
        {
          tone: "danger",
          badge: "Security Alert",
          preheader: "Your Safora password was changed and other sessions were signed out.",
        },
      );
      return { subject, text, html };
    }

    case "new-device-login": {
      const timestamp = formatDateReadable(vars.loggedInAt || new Date().toISOString());
      const deviceHint = sanitizePlainText(vars.deviceHint || "Unknown device", 200);
      const locationHint = sanitizePlainText(vars.locationHint || "Not available", 120);
      const subject = "New sign-in to your Safora account";
      const text = [
        `Hi ${name},`,
        "",
        "We noticed a new sign-in to your Safora account.",
        `Time: ${timestamp}`,
        `Device: ${deviceHint}`,
        `Approx. location: ${locationHint}`,
        "",
        "If this was you, no action is needed.",
        "If this was not you, change your password immediately and sign out of all devices in Safora.",
        "",
        SAFETY_FOOTER_TEXT,
      ].join("\n");
      const html = wrapHtml(
        "New sign-in detected",
        `<p style="margin:0 0 12px;font-size:14px;line-height:1.6;color:#334155;">Hi ${safeName}, a new session was just started on your Safora account.</p>
         ${renderDetailRows([
           { label: "Time", value: timestamp },
           { label: "Device", value: deviceHint },
           { label: "Location", value: locationHint },
         ])}
         <p style="margin:0 0 10px;font-size:13px;line-height:1.5;color:#64748b;">If this was you, you can ignore this email.</p>
         ${renderCallout("If you don&rsquo;t recognize this sign-in, change your password right away and use <strong>Sign out of all devices</strong> in Safora.", "warning")}`,
        {
          tone: "warning",
          badge: "Login Security",
          preheader: `New sign-in detected on ${deviceHint}.`,
        },
      );
      return { subject, text, html };
    }

    case "account-deletion-requested": {
      const scheduledFor = formatDateReadable(
        vars.scheduledFor || new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
      );
      const graceDays = Number(vars.graceDays) || 7;
      const reason = sanitizePlainText(vars.reason || "", 300);
      const subject = `Safora account deletion scheduled (${graceDays}-day review)`;
      const text = [
        `Hi ${name},`,
        "",
        `We received a request to delete your Safora account. It has been placed in a ${graceDays}-day review window before permanent removal.`,
        `Scheduled review date: ${scheduledFor}`,
        ...(reason ? [`Reason provided: ${reason}`] : []),
        "",
        `All active sessions have been signed out while your request is pending review. You can sign back in within ${graceDays} days to cancel this request via Profile -> Cancel Deletion Request.`,
        "",
        "Once approved and finalized, your profile, avatar, credentials, contacts, journeys, notifications, SOS audio, and chat media will be permanently removed or anonymized.",
        "",
        `If you did NOT request this, sign back in within ${graceDays} days to cancel it immediately and change your password.`,
        "",
        SAFETY_FOOTER_TEXT,
      ].join("\n");
      const html = wrapHtml(
        "Account deletion requested",
        `<p style="margin:0 0 12px;font-size:14px;line-height:1.6;color:#334155;">Hi ${safeName}, your request to delete your Safora account has entered a <strong>${graceDays}-day grace and review window</strong>. All active sessions have been signed out while pending review.</p>
         ${renderDetailRows([
           { label: "Status", value: "Pending Admin Review" },
           { label: "Scheduled for", value: scheduledFor },
           ...(reason ? [{ label: "Reason", value: reason }] : []),
         ])}
         ${renderCallout(`Changed your mind? Sign back in within <strong>${graceDays} days</strong> and cancel anytime via <strong>Profile &rarr; Cancel Deletion Request</strong>. Nothing has been deleted yet.`, "warning")}
         <p style="margin:12px 0 0;font-size:13px;line-height:1.5;color:#64748b;">If you did <strong>not</strong> make this request, sign back in right away to cancel it and update your password.</p>`,
        {
          tone: "warning",
          badge: `${graceDays}-Day Grace Period`,
          preheader: `Account deletion scheduled for ${scheduledFor}. Sign back in within ${graceDays} days to cancel.`,
        },
      );
      return { subject, text, html };
    }

    case "account-deletion-cancelled": {
      const rejectedByAdmin = Boolean(vars.rejectedByAdmin);
      const note = sanitizePlainText(vars.note || "", 300);
      const subject = rejectedByAdmin
        ? "Update on your Safora account deletion request"
        : "Your Safora account deletion request was cancelled";
      const intro = rejectedByAdmin
        ? `Hi ${name}, an administrator has declined your pending account deletion request and restored your account to normal status.`
        : `Hi ${name}, your pending account deletion request has been cancelled as requested.`;
      const text = [
        intro,
        ...(note ? [`Note: ${note}`] : []),
        "",
        "Your Safora account, trusted contacts, and saved data remain active and intact.",
        "",
        SAFETY_FOOTER_TEXT,
      ].join("\n");
      const html = wrapHtml(
        rejectedByAdmin ? "Deletion request closed" : "Deletion request cancelled",
        `<p style="margin:0 0 12px;font-size:14px;line-height:1.6;color:#334155;">${escapeHtml(intro)}</p>
         ${note ? renderDetailRows([{ label: "Note", value: note }]) : ""}
         ${renderCallout("Your Safora account remains <strong>active</strong> and none of your data was removed.", "success")}`,
        {
          tone: "success",
          badge: "Account Restored",
          preheader: "Your Safora account remains active — nothing was deleted.",
        },
      );
      return { subject, text, html };
    }

    case "account-deleted": {
      const timestamp = formatDateReadable(vars.deletedAt || new Date().toISOString());
      const subject = "Your Safora account has been deleted";
      const text = [
        `Hi ${name},`,
        "",
        `Your Safora account was permanently deleted on ${timestamp}.`,
        "",
        "What was removed:",
        "- Profile, avatar photo, credentials, sessions, and verification codes",
        "- Trusted contacts, Safe Walk journeys, GPS breadcrumbs, and notifications",
        "- Uploaded SOS audio files and chat media in cloud storage",
        "",
        "What remains anonymized for community safety statistics:",
        "- Hazard reports (identity removed)",
        "- Aggregate SOS counts (identity & audio removed, coordinates rounded to ~100 m)",
        "",
        SAFETY_FOOTER_TEXT,
      ].join("\n");
      const html = wrapHtml(
        "Account permanently deleted",
        `<p style="margin:0 0 12px;font-size:14px;line-height:1.6;color:#334155;">Hi ${safeName}, your Safora account was permanently deleted on <strong>${escapeHtml(timestamp)}</strong>.</p>
         ${renderBulletList(
           [
             "Profile details, avatar photo, credentials, active sessions, and OTP codes",
             "Trusted contacts, Safe Walk journeys, GPS breadcrumbs, and notifications",
             "Uploaded SOS audio evidence and chat media stored in the cloud",
           ],
           "Permanently removed",
         )}
         ${renderCallout("Hazard reports and aggregate SOS counts remain fully <strong>anonymized</strong> (identity &amp; audio stripped; SOS coordinates rounded to ~100 m) to preserve public safety statistics.", "brand")}`,
        {
          tone: "danger",
          badge: "Deletion Complete",
          preheader: "Your Safora account and personal data have been permanently deleted.",
        },
      );
      return { subject, text, html };
    }

    case "account-suspended": {
      const timestamp = formatDateReadable(vars.changedAt || new Date().toISOString());
      const reason = sanitizePlainText(vars.reason || "", 300);
      const subject = "Your Safora account has been suspended";
      const text = [
        `Hi ${name},`,
        "",
        `Your Safora account was suspended on ${timestamp}. All active sessions have been signed out.`,
        ...(reason ? [`Reason: ${reason}`] : []),
        "",
        "While suspended, you cannot sign in or receive in-app notifications. If you believe this was a mistake, please reach out to your Safora administrator.",
        "",
        SAFETY_FOOTER_TEXT,
      ].join("\n");
      const html = wrapHtml(
        "Account suspended",
        `<p style="margin:0 0 12px;font-size:14px;line-height:1.6;color:#334155;">Hi ${safeName}, your Safora account has been suspended by an administrator and all active sessions were signed out.</p>
         ${renderDetailRows([
           { label: "Effective", value: timestamp },
           ...(reason ? [{ label: "Reason", value: reason }] : []),
         ])}
         ${renderCallout("If you believe this action was taken in error, please contact your Safora platform administrator for review.", "danger")}`,
        {
          tone: "danger",
          badge: "Account Notice",
          preheader: "Your Safora account has been suspended.",
        },
      );
      return { subject, text, html };
    }

    case "account-reactivated": {
      const timestamp = formatDateReadable(vars.changedAt || new Date().toISOString());
      const subject = "Your Safora account has been reactivated";
      const text = [
        `Hi ${name},`,
        "",
        `Good news — your Safora account was reactivated on ${timestamp}.`,
        "You can now sign in again and resume using Safe Walks and guardian alerts.",
        "",
        SAFETY_FOOTER_TEXT,
      ].join("\n");
      const html = wrapHtml(
        "Account reactivated",
        `<p style="margin:0 0 12px;font-size:14px;line-height:1.6;color:#334155;">Hi ${safeName}, your Safora account has been restored and is active again.</p>
         ${renderDetailRows([{ label: "Restored at", value: timestamp }])}
         ${renderCallout("You can sign in immediately and continue using Safe Walks, hazard reports, and guardian safety features.", "success")}`,
        {
          tone: "success",
          badge: "Account Active",
          preheader: "Your Safora account has been reactivated.",
        },
      );
      return { subject, text, html };
    }

    case "guardian-invite": {
      const wardName = sanitizePlainText(vars.wardName || "Someone you know", 100);
      const inviteToken = sanitizePlainText(vars.inviteToken || "", 128);
      const safeWard = escapeHtml(wardName);
      const safeToken = escapeHtml(inviteToken);
      const subject = `${wardName} added you as a Safora Safety Guardian`;
      const text = [
        `Hi ${name},`,
        "",
        `${wardName} added you as a trusted Safety Guardian on Safora.`,
        "",
        "What you will receive if you accept:",
        "- Live location during Safe Walks they start",
        "- Emergency SOS alerts with location and audio links",
        "",
        "How to accept:",
        "1. Open the Safora app and sign in with a verified email address.",
        "2. Check Profile -> Escorting -> Pending Requests, OR paste this invite code:",
        inviteToken,
        "",
        "This invite code expires in 7 days.",
        "Don't know this person? Ignore this email, or open the request in Safora and tap \"I don't know this person\" to block them.",
        "If you do not see future emails, check your spam folder.",
        "",
        SAFETY_FOOTER_TEXT,
      ].join("\n");
      const html = wrapHtml(
        "Safety Guardian Invitation",
        `<p style="margin:0 0 12px;font-size:14px;line-height:1.6;color:#334155;">Hi ${safeName}, <strong>${safeWard}</strong> added you as a trusted Safety Guardian on Safora.</p>
         ${renderBulletList(
           [
             "Live location updates during Safe Walks they start",
             "Emergency SOS alerts with coordinates and audio evidence links",
           ],
           "If you accept, you will receive",
         )}
         ${
           inviteToken
             ? `<p style="margin:12px 0 6px;font-size:13px;line-height:1.5;color:#334155;">Open Safora with a verified email and accept in <strong>Profile → Escorting</strong>, or paste this invite code (valid 7 days):</p>
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:10px 0 14px;">
                  <tr>
                    <td style="font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:13px;word-break:break-all;padding:12px 14px;background:#f8fafc;border:1px solid #cbd5e1;border-radius:8px;color:#0f172a;">${safeToken}</td>
                  </tr>
                </table>`
             : ""
         }
         ${renderCallout(`Don&rsquo;t know ${safeWard}? Ignore this email, or tap <strong>&ldquo;I don&rsquo;t know this person&rdquo;</strong> in the app to block future invitations.`, "warning")}`,
        {
          tone: "brand",
          badge: "Guardian Invite",
          preheader: `${wardName} invited you to be their Safety Guardian on Safora.`,
        },
      );
      return { subject, text, html };
    }

    case "guardian-accepted": {
      const guardianName = sanitizePlainText(vars.guardianName || "Your contact", 100);
      const timestamp = formatDateReadable(vars.acceptedAt || new Date().toISOString());
      const subject = `${guardianName} accepted your Safora guardian invite`;
      const text = [
        `Hi ${name},`,
        "",
        `${guardianName} accepted your invitation to be a Safora Safety Guardian.`,
        `Accepted at: ${timestamp}`,
        "",
        "They will now receive live Safe Walk updates and emergency SOS alerts when selected.",
        "",
        SAFETY_FOOTER_TEXT,
      ].join("\n");
      const html = wrapHtml(
        "Safety Guardian connected",
        `<p style="margin:0 0 12px;font-size:14px;line-height:1.6;color:#334155;">Hi ${safeName}, <strong>${escapeHtml(guardianName)}</strong> accepted your Safety Guardian invitation.</p>
         ${renderDetailRows([
           { label: "Guardian", value: guardianName },
           { label: "Accepted at", value: timestamp },
         ])}
         ${renderCallout("They are now active in your safety circle and can receive Safe Walk tracking and SOS alerts.", "success")}`,
        {
          tone: "success",
          badge: "Guardian Accepted",
          preheader: `${guardianName} is now connected as your Safety Guardian.`,
        },
      );
      return { subject, text, html };
    }

    case "guardian-declined": {
      const guardianName = sanitizePlainText(vars.guardianName || "Your contact", 100);
      const isRevoked = vars.action === "revoked";
      const subject = isRevoked
        ? `${guardianName} stepped down as your Safety Guardian`
        : `${guardianName} declined your Safety Guardian invite`;
      const text = [
        `Hi ${name},`,
        "",
        `${guardianName} ${isRevoked ? "stepped down from" : "declined"} your Safora Safety Guardian circle.`,
        "They will no longer receive your Safe Walk location updates or emergency SOS alerts.",
        "",
        "We recommend keeping at least one active accepted guardian in Profile -> Trusted Contacts.",
        "",
        SAFETY_FOOTER_TEXT,
      ].join("\n");
      const html = wrapHtml(
        isRevoked ? "Guardian link ended" : "Guardian invitation declined",
        `<p style="margin:0 0 12px;font-size:14px;line-height:1.6;color:#334155;">Hi ${safeName}, <strong>${escapeHtml(guardianName)}</strong> ${isRevoked ? "stepped down as your Safety Guardian" : "declined your Safety Guardian invitation"}.</p>
         ${renderCallout("They will no longer receive your live Safe Walk updates or SOS alerts. Consider adding another trusted contact in <strong>Profile → Trusted Contacts</strong>.", "warning")}`,
        {
          tone: "warning",
          badge: "Circle Update",
          preheader: `${guardianName} ${isRevoked ? "left your guardian circle" : "declined your invitation"}.`,
        },
      );
      return { subject, text, html };
    }

    case "sos-escalation-notice": {
      const walkerName = sanitizePlainText(vars.walkerName || "A Safora user", 100);
      const timestamp = formatDateReadable(vars.triggeredAt || new Date().toISOString());
      const tier = Number(vars.tier) || 1;
      const reason = sanitizePlainText(vars.reason || "Emergency SOS triggered", 200);
      const locationText = sanitizePlainText(vars.locationText || "Location unavailable", 160);
      const mapUrlRaw = String(vars.mapUrl || "").trim();
      const mapUrl =
        mapUrlRaw.startsWith("https://") || mapUrlRaw.startsWith("http://")
          ? mapUrlRaw
          : "";
      const subject = `URGENT: Safora SOS alert for ${walkerName}`;
      const text = [
        `Hi ${name},`,
        "",
        `URGENT SAFETY ALERT (Escalation Tier ${tier}): ${walkerName} may need immediate help.`,
        `Reason: ${reason}`,
        `Time: ${timestamp}`,
        `Location: ${locationText}`,
        ...(mapUrl ? [`Map link: ${mapUrl}`] : []),
        "",
        "Open the Safora app immediately to view live details and acknowledge this alert.",
        "If you believe they are in immediate danger, call 112 right away.",
        "",
        SAFETY_FOOTER_TEXT,
      ].join("\n");
      const html = wrapHtml(
        `SOS Alert: ${walkerName}`,
        `<p style="margin:0 0 12px;font-size:14px;line-height:1.6;color:#334155;">Hi ${safeName}, an escalated emergency alert (<strong>Tier ${tier}</strong>) has been issued for <strong>${escapeHtml(walkerName)}</strong>.</p>
         ${renderDetailRows([
           { label: "Reason", value: reason },
           { label: "Time", value: timestamp },
           { label: "Location", value: locationText },
         ])}
         ${
           mapUrl
             ? `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:14px 0;">
                  <tr>
                    <td style="border-radius:8px;background:#dc2626;">
                      <a href="${escapeHtml(mapUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:11px 18px;font-size:14px;font-weight:700;color:#ffffff;text-decoration:none;">Open Map Location</a>
                    </td>
                  </tr>
                </table>`
             : ""
         }
         ${renderCallout("Open the Safora app now to acknowledge this alert. <strong>Call 112 immediately</strong> if you suspect real danger.", "danger")}`,
        {
          tone: "danger",
          badge: `SOS Tier ${tier}`,
          preheader: `URGENT: SOS alert for ${walkerName}. Open Safora or call 112.`,
        },
      );
      return { subject, text, html };
    }

    case "staff-welcome": {
      const roleLabel = sanitizePlainText(vars.role || "moderator", 32).toUpperCase();
      const loginEmail = sanitizePlainText(vars.email || "", 160);
      const tempPassword = String(vars.password || "").slice(0, 128);
      const isStaff = roleLabel === "ADMIN" || roleLabel === "MODERATOR";
      const portalUrlRaw = String(vars.portalUrl || "https://safora-admin.onrender.com").trim();
      const portalUrl =
        portalUrlRaw.startsWith("https://") || portalUrlRaw.startsWith("http://")
          ? portalUrlRaw
          : "https://safora-admin.onrender.com";
      const subject = isStaff
        ? `Your Safora ${roleLabel} account credentials`
        : "Your Safora account has been created";
      const text = [
        `Hi ${name},`,
        "",
        `An administrator has created your Safora account (${roleLabel}). Your email is already verified — no verification code is needed.`,
        "",
        `Login email: ${loginEmail}`,
        `Temporary password: ${tempPassword}`,
        ...(isStaff ? [`Operations portal: ${portalUrl}`] : []),
        "",
        "For your security, please change this password after your first sign-in.",
        "If you did not expect this account, contact your Safora administrator immediately.",
        "",
        SAFETY_FOOTER_TEXT,
      ].join("\n");
      const html = wrapHtml(
        isStaff ? `Welcome, ${roleLabel}` : "Your Safora account is ready",
        `<p style="margin:0 0 12px;font-size:14px;line-height:1.6;color:#334155;">Hi ${safeName}, an administrator has created your Safora account with <strong>${escapeHtml(roleLabel)}</strong> clearance. Your email is already verified — you can sign in right away.</p>
         ${renderDetailRows([
           { label: "Role", value: roleLabel },
           { label: "Login Email", value: loginEmail },
         ])}
         <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:18px 0;">
           <tr>
             <td align="center" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:16px;">
               <div style="font-size:11px;font-weight:700;letter-spacing:1.2px;text-transform:uppercase;color:#64748b;margin-bottom:6px;">Temporary Password</div>
               <div style="font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:20px;font-weight:800;letter-spacing:1px;color:#0f172a;word-break:break-all;">${escapeHtml(tempPassword)}</div>
             </td>
           </tr>
         </table>
         ${
           isStaff
             ? `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:14px 0;">
                  <tr>
                    <td style="border-radius:8px;background:#0d9488;">
                      <a href="${escapeHtml(portalUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:11px 18px;font-size:14px;font-weight:700;color:#ffffff;text-decoration:none;">Sign In to Operations Portal</a>
                    </td>
                  </tr>
                </table>`
             : ""
         }
         ${renderCallout("For your security, please change this temporary password in <strong>Settings</strong> immediately after your first sign-in.", "warning")}`,
        {
          tone: "brand",
          badge: roleLabel,
          preheader: `Your Safora ${roleLabel} account is ready. Sign in with your temporary password.`,
        },
      );
      return { subject, text, html };
    }

    case "role-updated": {
      const previousRole = sanitizePlainText(vars.previousRole || "user", 32).toUpperCase();
      const newRole = sanitizePlainText(vars.newRole || "user", 32).toUpperCase();
      const timestamp = formatDateReadable(vars.changedAt || new Date().toISOString());
      const isStaff = newRole === "ADMIN" || newRole === "MODERATOR";
      const portalUrlRaw = String(vars.portalUrl || "https://safora-admin.onrender.com").trim();
      const portalUrl = portalUrlRaw.startsWith("https://") || portalUrlRaw.startsWith("http://")
        ? portalUrlRaw
        : "https://safora-admin.onrender.com";
      const subject = `Your Safora account role was updated to ${newRole}`;
      const text = [
        `Hi ${name},`,
        "",
        `An administrator updated your Safora role from ${previousRole} to ${newRole} on ${timestamp}.`,
        isStaff
          ? `You can now sign in to the Operations Command Portal at ${portalUrl} using your existing Safora email and password.`
          : "Your access to the Operations Command Portal has been removed and active sessions were signed out.",
        "",
        "If you did not expect this change, please contact your Safora administrator.",
        "",
        SAFETY_FOOTER_TEXT,
      ].join("\n");
      const html = wrapHtml(
        "Account role updated",
        `<p style="margin:0 0 12px;font-size:14px;line-height:1.6;color:#334155;">Hi ${safeName}, an administrator updated your Safora account clearance.</p>
         ${renderDetailRows([
           { label: "Previous Role", value: previousRole },
           { label: "New Role", value: newRole },
           { label: "Effective", value: timestamp },
         ])}
         ${
           isStaff
             ? `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:14px 0;">
                  <tr>
                    <td style="border-radius:8px;background:#0d9488;">
                      <a href="${escapeHtml(portalUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:11px 18px;font-size:14px;font-weight:700;color:#ffffff;text-decoration:none;">Open Operations Portal</a>
                    </td>
                  </tr>
                </table>
                ${renderCallout("Use your existing Safora email and password to sign in. Only permissions assigned to your role will be visible.", "brand")}`
             : renderCallout("Your staff portal permissions were removed and existing sessions were signed out for security.", "warning")
         }`,
        {
          tone: isStaff ? "brand" : "warning",
          badge: newRole,
          preheader: `Your Safora role changed from ${previousRole} to ${newRole}.`,
        },
      );
      return { subject, text, html };
    }

    case "email-changed": {
      const name = sanitizePlainText(vars.name || "there", 80);
      const newEmail = sanitizePlainText(vars.newEmail || "a new email address", 160);
      const timestamp = formatDateReadable(vars.changedAt || new Date().toISOString());
      const subject = "Your Safora account email was changed";
      const text = [
        `Hi ${name},`,
        "",
        `The email address on your Safora account was changed to ${newEmail} on ${timestamp}.`,
        "",
        "If you did not make this change, please contact Safora support immediately.",
        "",
        SAFETY_FOOTER_TEXT,
      ].join("\n");
      const html = wrapHtml(
        "Account Email Changed",
        `<p style="margin:0 0 12px;font-size:14px;line-height:1.6;color:#334155;">Hi ${escapeHtml(name)}, the email address on your Safora account was updated.</p>
         ${renderDetailRows([
           { label: "New Email", value: newEmail },
           { label: "Changed At", value: timestamp },
         ])}
         ${renderCallout("If you did not make this change, contact Safora support immediately to secure your account.", "warning")}`,
        {
          tone: "warning",
          badge: "Security Alert",
          preheader: `Your Safora account email was changed to ${newEmail}.`,
        },
      );
      return { subject, text, html };
    }
  }
}
