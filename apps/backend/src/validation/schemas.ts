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
  ageConfirmed18Plus: z.boolean().optional(),
  age_confirmed_18_plus: z.boolean().optional(),
  ageConfirmedAt: isoDateString.optional(),
  age_confirmed_at: isoDateString.optional(),
  consents: z
    .object({
      location: z.boolean().optional(),
      microphone: z.boolean().optional(),
      notifications: z.boolean().optional(),
      sms: z.boolean().optional(),
    })
    .optional(),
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
    "harassment",
    "landslide",
    "wildlife",
    "poor_coverage",
    "damaged_bridge",
    "other",
  ]),
  title: z.string().min(3, "Title must be at least 3 characters").max(200),
  description: z.string().max(1000).optional(),
  severity: z.coerce.number().int().min(1).max(5),
  latitude: z.coerce.number().min(-90).max(90),
  longitude: z.coerce.number().min(-180).max(180),
  photo_url: httpUrl.optional().nullable(),
  source: z
    .enum([
      "campus_security",
      "municipal_sync",
      "police_liaison",
      "admin_dispatch",
      "community_crowdsource",
    ])
    .optional(),
  showReporterName: z.boolean().optional().default(false),
  exif: z
    .object({
      hasExif: z.boolean().optional(),
      lat: z.coerce.number().min(-90).max(90).optional(),
      lng: z.coerce.number().min(-180).max(180).optional(),
      takenAt: z.string().max(64).optional(),
    })
    .optional()
    .nullable(),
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

export const startJourneySchema = z
  .object({
    origin: z.object({
      latitude: z.number().min(-90).max(90),
      longitude: z.number().min(-180).max(180),
    }),
    destination: z
      .object({
        latitude: z.number().min(-90).max(90),
        longitude: z.number().min(-180).max(180),
      })
      .optional()
      .nullable(),
    planned_route: z
      .array(z.tuple([z.number(), z.number()]))
      .max(2000)
      .optional(),
    expected_duration_minutes: z.number().positive().max(1440).default(30),
    trusted_contact_ids: z.array(positiveIntId).max(20).optional(),
    type: z.enum(["safe_walk", "walk_with_me"]).optional().default("safe_walk"),
    mode: z.enum(["walk", "bicycle", "bike", "scooter", "car"]).optional().default("walk"),
  })
  .superRefine((data, ctx) => {
    if (data.type !== "walk_with_me" && !data.destination) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["destination"],
        message: "Destination is required for Safe Walk sessions",
      });
    }
    if (
      data.type === "walk_with_me" &&
      (data.expected_duration_minutes < 5 ||
        data.expected_duration_minutes > 30)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["expected_duration_minutes"],
        message: "Walk with me duration must be between 5 and 30 minutes",
      });
    }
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
  client_alert_id: z.string().trim().min(1).max(64).optional(),
  clientAlertId: z.string().trim().min(1).max(64).optional(),
  source: z
    .enum([
      "user",
      "watchdog",
      "test",
      "lockscreen_notification",
      "guard_notification",
      "shake",
      "quick_tile",
      "widget",
      "volume_pattern",
      "accessibility_button",
    ])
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

export const trustedContactSchema = z
  .object({
    name: z.string().min(2).max(100),
    phone: z.string().min(7).max(20),
    email: z.string().email().optional().nullable().or(z.literal("")),
    relationship: z.string().max(50).optional(),
    priorityTier: z.coerce.number().int().min(1).max(3).optional(),
    priority_tier: z.coerce.number().int().min(1).max(3).optional(),
  })
  .transform(({ priority_tier, priorityTier, ...rest }) => ({
    ...rest,
    priorityTier: (priorityTier ?? priority_tier ?? 1) as 1 | 2 | 3,
  }));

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

// V2 Phase 1: Refresh, OTP, Forgot/Reset Password & Account Deletion schemas
export const refreshTokenSchema = z.object({
  refreshToken: z.string().min(20, "Refresh token is required").max(512),
});

export const logoutSchema = z
  .object({
    refreshToken: z.string().min(20).max(512).optional(),
  })
  .optional()
  .default({});

export const verifyEmailConfirmSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, "Verification code must be 6 digits"),
});

export const forgotPasswordSchema = z.object({
  email: z.string().trim().email("Invalid email address"),
});

export const resetPasswordSchema = z.object({
  email: z.string().trim().email("Invalid email address"),
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, "Reset code must be 6 digits"),
  newPassword: z
    .string()
    .min(8, "New password must be at least 8 characters")
    .max(128, "New password must not exceed 128 characters"),
});

export const deleteAccountSchema = z
  .object({
    password: z.string().max(128).optional(),
    confirmEmail: z.string().trim().email().optional(),
    reason: z.string().trim().max(500).optional(),
  })
  .optional()
  .default({});

export const rejectDeletionRequestSchema = z
  .object({
    reason: z.string().trim().max(500).optional(),
  })
  .optional()
  .default({});

// V2 Phase 3: Escalation ladder, Check-Ins, Battery Switch, Walk-With-Me, Scheduled Walks
export const smsStatusSchema = z.object({
  results: z
    .array(
      z.object({
        contactId: positiveIntId.optional().nullable(),
        tier: z.coerce.number().int().min(1).max(3).optional(),
        status: z.enum(["queued", "sent", "failed", "delivered"]),
        error: z.string().max(300).optional().nullable(),
      }),
    )
    .min(1)
    .max(20),
});

export const extendJourneySchema = z.object({
  minutes: z.coerce.number().int().min(5).max(120).default(15),
});

export const batteryWarningSchema = z.object({
  batteryLevel: z.coerce.number().int().min(0).max(100),
  cancelled: z.boolean().optional().default(false),
  latitude: z.coerce.number().min(-90).max(90).optional(),
  longitude: z.coerce.number().min(-180).max(180).optional(),
});

export const checkinCreateSchema = z.object({
  reason: z.string().trim().max(30).optional().nullable(),
  durationMinutes: z.coerce.number().int().min(15).max(480),
  contactIds: z.array(positiveIntId).max(20).optional().default([]),
});

export const scheduledWalkCreateSchema = z
  .object({
    destinationLat: z.coerce.number().min(-90).max(90).optional().nullable(),
    destinationLng: z.coerce.number().min(-180).max(180).optional().nullable(),
    destinationLabel: z.string().trim().max(200).optional().nullable(),
    dayOfWeek: z
      .array(z.coerce.number().int().min(0).max(6))
      .min(1, "Select at least one day of the week")
      .max(7),
    timeOfDay: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/, "Must be HH:MM (24-hour)"),
    active: z.boolean().optional().default(true),
  })
  .superRefine((data, ctx) => {
    const hasLat = data.destinationLat != null;
    const hasLng = data.destinationLng != null;
    if (hasLat !== hasLng) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [hasLat ? "destinationLng" : "destinationLat"],
        message: "Both destinationLat and destinationLng must be provided together",
      });
    }
  });

export const scheduledWalkUpdateSchema = z
  .object({
    destinationLat: z.coerce.number().min(-90).max(90).optional().nullable(),
    destinationLng: z.coerce.number().min(-180).max(180).optional().nullable(),
    destinationLabel: z.string().trim().max(200).optional().nullable(),
    dayOfWeek: z
      .array(z.coerce.number().int().min(0).max(6))
      .min(1, "Select at least one day of the week")
      .max(7)
      .optional(),
    timeOfDay: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/, "Must be HH:MM (24-hour)")
      .optional(),
    active: z.boolean().optional(),
  });

// V2 Phase 4: /api/route request schema (MAP-4 / MAP-6)
export const computeRouteSchema = z
  .object({
    from: z.object({
      lat: z.coerce.number().min(-90).max(90),
      lng: z.coerce.number().min(-180).max(180),
    }),
    to: z.object({
      lat: z.coerce.number().min(-90).max(90),
      lng: z.coerce.number().min(-180).max(180),
    }),
    mode: z.enum(["walk", "bicycle", "scooter", "car", "bike"]).optional().default("walk"),
    alternatives: z.boolean().optional().default(true),
    prefer: z.enum(["fastest", "safest"]).optional().default("fastest"),
    language: z.enum(["en", "hi"]).optional().default("en"),
  })
  .superRefine((data, ctx) => {
    const dLat = ((data.to.lat - data.from.lat) * Math.PI) / 180;
    const dLng = ((data.to.lng - data.from.lng) * Math.PI) / 180;
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos((data.from.lat * Math.PI) / 180) *
        Math.cos((data.to.lat * Math.PI) / 180) *
        Math.sin(dLng / 2) ** 2;
    const distM =
      6371000 * 2 * Math.atan2(Math.sqrt(Math.max(0, a)), Math.sqrt(Math.max(0, 1 - a)));
    if (distM < 10) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["to"],
        message: "Origin and destination must be at least 10 meters apart",
      });
    }
    if (distM > 250000) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["to"],
        message: "Route distance exceeds 250 km limit",
      });
    }
  });

// V2 Phase 6: Encrypted Medical Card (MED-1)
export const medicalCardSchema = z
  .object({
    bloodGroup: z.string().trim().max(10).optional().nullable(),
    allergies: z.string().trim().max(400).optional().nullable(),
    conditions: z.string().trim().max(400).optional().nullable(),
    medications: z.string().trim().max(400).optional().nullable(),
    notes: z.string().trim().max(500).optional().nullable(),
  })
  .refine(
    (d) =>
      Boolean(
        (d.bloodGroup && d.bloodGroup.trim()) ||
          (d.allergies && d.allergies.trim()) ||
          (d.conditions && d.conditions.trim()) ||
          (d.medications && d.medications.trim()) ||
          (d.notes && d.notes.trim()),
      ),
    { message: "Provide at least one medical field or delete the card instead." },
  );

// V2 Phase 7: Staged Chat (CHT-1..3)
export const openThreadSchema = z.object({
  kind: z.enum(["journey", "sos", "direct"]),
  refId: positiveIntId.optional().nullable(),
  peerUserId: positiveIntId.optional().nullable(),
});

export const sendMessageSchema = z.object({
  clientId: z.string().uuid("clientId must be a valid UUID"),
  kind: z.enum(["text", "quick"]).optional().default("text"),
  body: z
    .string()
    .trim()
    .min(1, "Message cannot be empty")
    .max(2000, "Message must not exceed 2000 characters"),
});

export const reportMessageSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(3, "Please provide a brief reason")
    .max(500, "Reason must not exceed 500 characters"),
});

export const muteThreadSchema = z.object({
  muted: z.boolean(),
});

export const safetyCodesSchema = z.object({
  duressPin: z.string().max(32).nullable().optional(),
  duressCodeword: z.string().max(200).nullable().optional(),
});
