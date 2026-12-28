import { Request, Response, NextFunction } from "express";

interface RateLimitRecord {
  count: number;
  resetTime: number;
}

export interface RateLimiterOptions {
  windowMs: number;
  max: number;
  message?: string;
  keyGenerator?: (req: Request) => string;
  skipSuccessfulRequests?: boolean;
}

const MAX_RATE_LIMIT_ENTRIES = 5000;

export function createRateLimiter(options: RateLimiterOptions) {
  const hits = new Map<string, RateLimitRecord>();
  const boundSkipResponses = new WeakMap<Response, Set<string>>();

  // Periodically clean up expired entries every 5 minutes
  const cleanupTimer = setInterval(
    () => {
      const now = Date.now();
      for (const [key, record] of hits.entries()) {
        if (now > record.resetTime) {
          hits.delete(key);
        }
      }
    },
    5 * 60 * 1000,
  );
  cleanupTimer.unref();

  return (req: Request, res: Response, next: NextFunction): void => {
    const key = options.keyGenerator
      ? options.keyGenerator(req)
      : req.ip || req.socket.remoteAddress || "unknown";
    const now = Date.now();
    const record = hits.get(key);

    const setupSkipSuccess = (trackedRecord: RateLimitRecord) => {
      if (!options.skipSuccessfulRequests) return;
      let boundKeys = boundSkipResponses.get(res);
      if (!boundKeys) {
        boundKeys = new Set<string>();
        boundSkipResponses.set(res, boundKeys);
      }
      if (boundKeys.has(key)) return;
      boundKeys.add(key);
      res.on("finish", () => {
        if (res.statusCode < 400) {
          // Only decrement if the map still points to the same window record
          const current = hits.get(key);
          if (current === trackedRecord) {
            current.count = Math.max(0, current.count - 1);
          }
        }
      });
    };

    if (!record || now > record.resetTime) {
      if (!record && hits.size >= MAX_RATE_LIMIT_ENTRIES) {
        for (const [k, r] of hits.entries()) {
          if (now > r.resetTime) {
            hits.delete(k);
          }
        }
        if (hits.size >= MAX_RATE_LIMIT_ENTRIES) {
          const oldestKey = hits.keys().next().value;
          if (oldestKey !== undefined) {
            hits.delete(oldestKey);
          }
        }
      }
      const newRecord: RateLimitRecord = {
        count: 1,
        resetTime: now + options.windowMs,
      };
      if (record) {
        hits.delete(key);
      }
      hits.set(key, newRecord);
      setupSkipSuccess(newRecord);
      return next();
    }

    record.count++;
    if (record.count > options.max) {
      res.status(429).json({
        success: false,
        message:
          options.message || "Too many requests. Please try again later.",
        retryAfterSeconds: Math.ceil((record.resetTime - now) / 1000),
      });
      return;
    }

    setupSkipSuccess(record);
    next();
  };
}

/**
 * Key generator for authenticated routes: keys by `user:${req.user.id}`
 * falling back to `ip:${req.ip}` if unauthenticated.
 * Prevents mobile carrier CGNAT and campus Wi-Fi shared IPs from exhausting individual limits.
 */
export const userOrIpKeyGenerator = (req: Request): string => {
  const userId = (req as any).user?.id;
  if (userId !== undefined && userId !== null) {
    return `user:${userId}`;
  }
  return `ip:${req.ip || req.socket.remoteAddress || "unknown"}`;
};

/**
 * Key generator for login attempts by account email.
 */
export const loginEmailKeyGenerator = (req: Request): string => {
  const email = req.body?.email;
  if (typeof email === "string" && email.trim()) {
    return `email:${email.trim().toLowerCase()}`;
  }
  return `ip:${req.ip || req.socket.remoteAddress || "unknown"}`;
};

/**
 * Key generator for login attempts by network IP.
 */
export const loginIpKeyGenerator = (req: Request): string => {
  return `ip:${req.ip || req.socket.remoteAddress || "unknown"}`;
};

// Registration rate limiters:
// 1. Per-email limit: 5 registration attempts per 15 minutes to prevent hammering a single email address
export const registerEmailRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 5,
  keyGenerator: loginEmailKeyGenerator,
  message:
    "Too many registration attempts for this email address. Please try again after 15 minutes.",
});

// 2. Network IP ceiling: 60 registrations per 15 minutes per IP (supports classrooms/evaluators on campus Wi-Fi)
export const registerIpRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 60,
  keyGenerator: loginIpKeyGenerator,
  message:
    "Too many account registrations from this network. Please try again after 15 minutes.",
});

// Backward-compatible alias for registration IP limiter
export const authRateLimiter = registerIpRateLimiter;

// Dual-tier login limiters:
// 1. Per-account limit: 10 failed attempts per 15 minutes, successful logins skipped
export const loginEmailRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  keyGenerator: loginEmailKeyGenerator,
  skipSuccessfulRequests: true,
  message:
    "Too many failed login attempts for this account. Please try again after 15 minutes.",
});

// 2. Network ceiling: 100 attempts per 15 minutes, successful logins skipped
export const loginIpRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 100,
  keyGenerator: loginIpKeyGenerator,
  skipSuccessfulRequests: true,
  message:
    "Too many login attempts from this network. Please try again after 15 minutes.",
});

// 10 requests per minute for emergency SOS trigger (keyed by user ID)
export const sosRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 10,
  keyGenerator: userOrIpKeyGenerator,
  message:
    "Too many SOS requests triggered in a short period. Please wait 1 minute.",
});

// Up to 60 chunks per minute for real-time ambient audio streaming (keyed by user ID)
export const audioChunkRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 60,
  keyGenerator: userOrIpKeyGenerator,
  message: "Too many audio chunks transmitted in a short period.",
});

// 20 reports per 15 minutes (keyed by user ID)
export const reportCreateRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 20,
  keyGenerator: userOrIpKeyGenerator,
  message:
    "Too many safety incident reports submitted. Please wait before reporting again.",
});

// 30 requests per 15 minutes for checking registered guardian accounts (keyed by user ID)
export const checkGuardianRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 30,
  keyGenerator: userOrIpKeyGenerator,
  message:
    "Too many guardian verification requests. Please wait before checking again.",
});

// 30 audio evidence uploads per 15 minutes (allows continuous 5s emergency streaming pipeline)
export const uploadAudioRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 30,
  keyGenerator: userOrIpKeyGenerator,
  message:
    "Too many audio evidence uploads. Please wait before uploading again.",
});

// 5 test guardian drills per 15 minutes (keyed by user ID)
export const testGuardianRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 5,
  keyGenerator: userOrIpKeyGenerator,
  message:
    "Too many test safety drills dispatched. Please wait before testing again.",
});

// 15 hazard photo uploads per 15 minutes (keyed by user ID)
export const photoUploadRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 15,
  keyGenerator: userOrIpKeyGenerator,
  message: "Too many photo uploads. Please wait before uploading again.",
});

// 5 password change attempts per 15 minutes (keyed by user ID)
export const changePasswordRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 5,
  keyGenerator: userOrIpKeyGenerator,
  message: "Too many password change attempts. Please try again later.",
});

// 20 trusted contact additions per 15 minutes (keyed by user ID)
export const contactCreateRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 20,
  keyGenerator: userOrIpKeyGenerator,
  message:
    "Too many trusted contact additions. Please wait before trying again.",
});

// 30 report confirmations per 15 minutes (keyed by user ID)
export const reportConfirmRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 30,
  keyGenerator: userOrIpKeyGenerator,
  message: "Too many report confirmations. Please wait before trying again.",
});

// 2 diagnostic benchmark runs per minute (keyed by user ID)
export const benchmarkRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 2,
  keyGenerator: userOrIpKeyGenerator,
  message: "Benchmark recently executed. Please wait before running again.",
});

// 60 reverse-geocoding requests per minute (per user ID, or per IP when guest)
export const geoReverseRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 60,
  keyGenerator: userOrIpKeyGenerator,
  message: "Too many reverse geocoding requests. Please try again shortly.",
});

// 30 geocoding search requests per minute (per user ID, or per IP when guest)
export const geoSearchRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 30,
  keyGenerator: userOrIpKeyGenerator,
  message: "Too many location search requests. Please try again shortly.",
});

// V2 Phase 1: E-mail verification, password reset, refresh & account deletion limiters
export const verifyEmailRequestRateLimiter = createRateLimiter({
  windowMs: 60 * 60 * 1000, // 5 per hour per user
  max: 5,
  keyGenerator: userOrIpKeyGenerator,
  message:
    "Too many verification email requests. Please wait before requesting another code.",
});

export const verifyEmailConfirmRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 15,
  keyGenerator: userOrIpKeyGenerator,
  message: "Too many verification attempts. Please try again later.",
});

export const forgotPasswordEmailRateLimiter = createRateLimiter({
  windowMs: 60 * 60 * 1000, // 3 per hour per email
  max: 3,
  keyGenerator: loginEmailKeyGenerator,
  message:
    "Too many password reset requests for this email. Please try again later.",
});

export const forgotPasswordIpRateLimiter = createRateLimiter({
  windowMs: 60 * 60 * 1000, // 30 per hour per IP (CGNAT-friendly alongside strict per-email cap)
  max: 30,
  keyGenerator: loginIpKeyGenerator,
  message:
    "Too many password reset requests from this network. Please try again later.",
});

export const resetPasswordRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 15,
  keyGenerator: (req: Request) => {
    const rawEmail =
      typeof req.body?.email === "string"
        ? req.body.email.trim().toLowerCase()
        : "";
    const ip = loginIpKeyGenerator(req);
    return rawEmail ? `reset:${ip}:${rawEmail}` : `reset:${ip}`;
  },
  message: "Too many password reset attempts. Please try again later.",
});

export const refreshTokenRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 180,
  keyGenerator: loginIpKeyGenerator,
  message: "Too many token refresh requests. Please try again later.",
});

export const deleteAccountRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 5,
  keyGenerator: userOrIpKeyGenerator,
  message: "Too many account deletion attempts. Please wait before retrying.",
});

export const logoutRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 60,
  keyGenerator: loginIpKeyGenerator,
  message: "Too many logout requests. Please try again later.",
});

// V2 Phase 2: Guardian invitation limits (ACC-5)
export const guardianInviteDailyRateLimiter = createRateLimiter({
  windowMs: 24 * 60 * 60 * 1000,
  max: 10,
  keyGenerator: userOrIpKeyGenerator,
  message:
    "Daily guardian invitation limit reached (10 per day). Please try again tomorrow.",
});

export const guardianResendRateLimiter = createRateLimiter({
  windowMs: 60 * 60 * 1000,
  max: 10,
  keyGenerator: userOrIpKeyGenerator,
  message:
    "Too many invitation resend attempts. Please wait before trying again.",
});

// V2 Phase 3: Escalation ladder, check-ins, battery warnings & scheduled walks limiters
export const sosAckRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 20,
  keyGenerator: userOrIpKeyGenerator,
  message: "Too many acknowledgement requests. Please wait a moment.",
});

export const smsStatusRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 20,
  keyGenerator: userOrIpKeyGenerator,
  message: "Too many SMS delivery status reports. Please wait a moment.",
});

export const deliveriesReadRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 60,
  keyGenerator: userOrIpKeyGenerator,
  message: "Too many delivery status requests. Please wait a moment.",
});

export const journeyExtendRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 20,
  keyGenerator: userOrIpKeyGenerator,
  message: "Too many journey extension requests. Please wait.",
});

export const batteryWarningRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 20,
  keyGenerator: userOrIpKeyGenerator,
  message: "Too many battery warning updates. Please wait.",
});

export const journeyStatusReadRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 60,
  keyGenerator: userOrIpKeyGenerator,
  message: "Too many journey status requests. Please wait.",
});

export const checkinWriteRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 20,
  keyGenerator: userOrIpKeyGenerator,
  message: "Too many check-in requests. Please wait before trying again.",
});

export const scheduledWalkRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 30,
  keyGenerator: userOrIpKeyGenerator,
  message: "Too many scheduled walk changes. Please wait before trying again.",
});

// V2 Phase 7: Chat rate limiters (CHT-1..3: 20 messages/min/user per spec)
export const chatMessageRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 20,
  keyGenerator: userOrIpKeyGenerator,
  message: "Too many messages sent. Please wait a moment before sending again.",
});

export const chatMediaRateLimiter = createRateLimiter({
  windowMs: 60 * 60 * 1000,
  max: 20,
  keyGenerator: userOrIpKeyGenerator,
  message: "Daily/hourly chat media upload limit reached.",
});

export const citizenDrillRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 5,
  keyGenerator: userOrIpKeyGenerator,
  message:
    "Too many SOS drills triggered. Please wait 15 minutes before testing again.",
});

// V2 Phase 4: Routing API rate limiter (MAP-4: 20/min per user)
export const routeRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 20,
  keyGenerator: userOrIpKeyGenerator,
  message: "Too many route requests. Please wait a moment.",
});

export const spatialReadRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 60,
  keyGenerator: userOrIpKeyGenerator,
  message: "Too many spatial safety queries. Please wait a moment.",
});

export const adminOpsWriteRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 30,
  keyGenerator: userOrIpKeyGenerator,
  message: "Too many administrative update requests. Please slow down.",
});
