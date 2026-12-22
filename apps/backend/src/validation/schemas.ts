import { z } from "zod";

export const registerSchema = z.object({
  name: z.string().min(2, "Name must be at least 2 characters").max(100),
  email: z.string().email("Invalid email address"),
  phone: z.string().optional(),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .max(128, "Password must not exceed 128 characters"),
});

export const loginSchema = z.object({
  email: z.string().email("Invalid email address"),
  password: z
    .string()
    .min(1, "Password is required")
    .max(128, "Password must not exceed 128 characters"),
});

export const googleAuthSchema = z.object({
  idToken: z.string().min(10, "Google ID token is required"),
});

export const changePasswordSchema = z
  .object({
    oldPassword: z.string().max(128).optional(),
    old_password: z.string().max(128).optional(),
    newPassword: z.string().max(128).optional(),
    new_password: z.string().max(128).optional(),
  })
  .refine(
    (data) => {
      const current = data.oldPassword || data.old_password;
      const next = data.newPassword || data.new_password;
      return Boolean(current && next && next.length >= 8 && next.length <= 128);
    },
    {
      message:
        "Both current password and new password (8-128 characters) are required",
    },
  );

const isoDateString = z
  .string()
  .refine((val) => !isNaN(Date.parse(val)), "Must be a valid ISO date string");

export const updateProfileSchema = z.object({
  name: z
    .string()
    .min(2, "Name must be at least 2 characters")
    .max(100)
    .optional(),
  email: z.string().email("Invalid email address").optional(),
  phone: z.string().max(25).optional().nullable(),
  blood_group: z.string().max(10).optional().nullable(),
  emergency_notes: z.string().max(500).optional().nullable(),
  age: z.coerce.number().int().min(1).max(120).optional().nullable(),
  ageNoticeAck: z.boolean().optional(),
  age_notice_ack: z.boolean().optional(),
  termsAcceptedAt: isoDateString.optional(),
  terms_accepted_at: isoDateString.optional(),
});

const httpUrl = z
  .string()
  .url("Must be a valid URL")
  .refine((url) => {
    try {
      const parsed = new URL(url);
      return parsed.protocol === "https:" || parsed.protocol === "http:";
    } catch {
      return false;
    }
  }, "Only http:// and https:// URLs are allowed");

export const createReportSchema = z.object({
  category: z.enum([
    "lighting",
    "road_hazard",
    "waterlogging",
    "isolated_area",
    "traffic",
    "other",
  ]),
  title: z.string().min(3, "Title must be at least 3 characters").max(200),
  description: z.string().max(1000).optional(),
  severity: z.coerce.number().int().min(1).max(5),
  latitude: z.coerce.number().min(-90).max(90),
  longitude: z.coerce.number().min(-180).max(180),
  photo_url: httpUrl.optional().nullable(),
});

export const moderateReportSchema = z.object({
  status: z.enum(["active", "resolved", "duplicate", "fake"]),
  resolutionNotes: z.string().max(1000).optional(),
  resolution_notes: z.string().max(1000).optional(),
});

export const confirmReportSchema = z
  .object({
    vote: z.enum(["present", "cleared"]).optional().default("present"),
  })
  .optional()
  .default({ vote: "present" });

export const nearbyReportsQuerySchema = z.object({
  lat: z.coerce.number().min(-90).max(90).default(30.3165),
  lng: z.coerce.number().min(-180).max(180).default(78.0322),
  radius: z.coerce.number().positive().max(500000).default(50000),
  limit: z.coerce.number().int().positive().max(1000).default(500),
  all: z.coerce.string().optional(),
});

const positiveIntId = z.union([
  z.number().int().positive().safe(),
  z
    .string()
    .regex(/^\d+$/, "Must be a positive integer ID")
    .transform((v) => Number(v))
    .refine((n) => Number.isSafeInteger(n) && n > 0, "Invalid ID"),
]);

export const startJourneySchema = z.object({
  origin: z.object({
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
  }),
  destination: z.object({
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
  }),
  planned_route: z
    .array(z.tuple([z.number(), z.number()]))
    .max(2000)
    .optional(),
  expected_duration_minutes: z.number().positive().max(1440).default(30),
  trusted_contact_ids: z.array(positiveIntId).max(20).optional(),
});

export const updateLocationSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  speed: z.number().optional().nullable(),
  battery: z.number().min(0).max(100).optional().nullable(),
  heading: z.number().optional(),
});

const cloudinaryAudioUrl = z
  .string()
  .url("Audio evidence must be a valid URL")
  .refine((url) => {
    if (!url) return true;
    try {
      const parsed = new URL(url);
      const cloudName = process.env.CLOUDINARY_CLOUD_NAME || "safora";
      if (parsed.protocol !== "https:") return false;
      if (parsed.hostname !== "res.cloudinary.com") return false;
      const allowedUploadPrefix = `/${cloudName}/video/upload/`;
      const allowedAuthPrefix = `/${cloudName}/video/authenticated/`;
      const pathMatches =
        parsed.pathname.startsWith(allowedUploadPrefix) ||
        parsed.pathname.startsWith(allowedAuthPrefix);
      if (!pathMatches) return false;
      return parsed.pathname.includes("/safora/sos_audio/");
    } catch {
      return false;
    }
  }, "Audio evidence URL must be hosted on SAFORA Cloudinary storage in /safora/sos_audio/")
  .optional()
  .nullable();

export const sosAlertSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  accuracy: z.number().optional(),
  battery_percentage: z.number().min(0).max(100).optional(),
  journey_id: positiveIntId.optional().nullable(),
  audio_url: cloudinaryAudioUrl,
  audioUrl: cloudinaryAudioUrl,
  is_test: z.boolean().optional(),
  isTest: z.boolean().optional(),
  source: z
    .enum(["user", "watchdog", "test", "lockscreen_notification"])
    .optional()
    .default("user"),
});

export const attachAudioSchema = z.object({
  audio_url: cloudinaryAudioUrl.refine(
    (url) => typeof url === "string" && url.length > 0,
    "Valid Cloudinary audio URL is required",
  ),
});

export const updateSosStatusSchema = z.object({
  status: z.enum(["dispatched", "acknowledged", "resolved"]),
});

export const trustedContactSchema = z.object({
  name: z.string().min(2).max(100),
  phone: z.string().min(7).max(20),
  email: z.string().email().optional().nullable().or(z.literal("")),
  relationship: z.string().max(50).optional(),
});

export const testGuardianSchema = z.object({
  contactId: z.union([z.string(), z.number()]),
});

export const streamAudioChunkSchema = z
  .object({
    alertId: positiveIntId.optional(),
    alert_id: positiveIntId.optional(),
    seq: z.number().int().min(0).max(1000),
    totalChunksExpected: z.number().int().min(1).max(1000).optional(),
    durationSec: z.number().positive().max(60).optional(),
    sampleRate: z.number().int().min(8000).max(48000).optional(),
    mimeType: z.string().max(100).optional(),
    data: z.string().min(1, "Base64 audio chunk data is required"),
    isLast: z.boolean().default(false),
  })
  .transform(({ alert_id, alertId, ...rest }) => ({
    ...rest,
    alertId: alertId ?? alert_id,
  }));

export const createAbuseFlagSchema = z.object({
  flaggedUserId: positiveIntId,
  reason: z
    .string()
    .trim()
    .min(5, "Reason must be at least 5 characters")
    .max(1000, "Reason must not exceed 1000 characters"),
  evidenceReportIds: z.array(positiveIntId).max(20).optional().default([]),
});

export const updateAbuseFlagSchema = z.object({
  status: z.enum(["actioned", "dismissed"]),
});
