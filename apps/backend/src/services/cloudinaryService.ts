import { v2 as cloudinary } from "cloudinary";
import crypto from "crypto";
// @ts-ignore - multer untyped module declaration fallback
import multer from "multer";
import { AppError } from "../errors/AppError";

// Configure Cloudinary strictly from environment variables
cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
  secure: true,
});

// Configure Multer for in-memory image streaming
const storage = multer.memoryStorage();

const ALLOWED_IMAGE_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
]);

const ALLOWED_AUDIO_EXTRA_MIME_TYPES = new Set(["video/mp4", "video/webm"]);

const ALLOWED_AVATAR_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
]);

function matchesMediaMagicBytes(buffer: Buffer, normalizedMime: string): boolean {
  if (buffer.length < 12) return false;
  if (normalizedMime === "image/jpeg") {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (normalizedMime === "image/png") {
    return (
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47
    );
  }
  if (normalizedMime === "image/webp") {
    return (
      buffer.slice(0, 4).toString("ascii") === "RIFF" &&
      buffer.slice(8, 12).toString("ascii") === "WEBP"
    );
  }
  if (normalizedMime === "audio/ogg") {
    return buffer.slice(0, 4).toString("ascii") === "OggS";
  }
  if (
    normalizedMime === "audio/m4a" ||
    normalizedMime === "audio/mp4" ||
    normalizedMime === "audio/x-m4a" ||
    normalizedMime === "video/mp4"
  ) {
    return buffer.slice(4, 8).toString("ascii") === "ftyp";
  }
  if (normalizedMime === "audio/wav" || normalizedMime === "audio/x-wav") {
    return (
      buffer.slice(0, 4).toString("ascii") === "RIFF" &&
      buffer.slice(8, 12).toString("ascii") === "WAVE"
    );
  }
  if (normalizedMime === "audio/mpeg" || normalizedMime === "audio/mp3") {
    return (
      buffer.slice(0, 3).toString("ascii") === "ID3" ||
      (buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0)
    );
  }
  if (normalizedMime === "audio/webm" || normalizedMime === "video/webm") {
    return (
      buffer[0] === 0x1a &&
      buffer[1] === 0x45 &&
      buffer[2] === 0xdf &&
      buffer[3] === 0xa3
    );
  }
  if (normalizedMime === "audio/aac") {
    return buffer[0] === 0xff && (buffer[1] === 0xf1 || buffer[1] === 0xf9);
  }
  if (normalizedMime === "image/heic" || normalizedMime === "image/heif") {
    return buffer.slice(4, 8).toString("ascii") === "ftyp";
  }
  return false;
}

const ALLOWED_HAZARD_MAGIC_MIMES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
];

const ALLOWED_AUDIO_MAGIC_MIMES = [
  "audio/wav",
  "audio/mpeg",
  "audio/mp4",
  "audio/ogg",
  "audio/webm",
  "audio/aac",
];

function detectAllowedAvatarMime(buffer: Buffer): string | null {
  for (const candidate of ALLOWED_AVATAR_MIME_TYPES) {
    if (matchesMediaMagicBytes(buffer, candidate)) {
      return candidate;
    }
  }
  return null;
}

function sanitizePublicId(raw: string): string {
  const cleaned = raw
    .replace(/\.\./g, "")
    .replace(/[\\/]/g, "-")
    .replace(/[^a-zA-Z0-9_-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60);
  return cleaned || "hazard-evidence";
}

export const uploadMiddleware = multer({
  storage,
  limits: {
    fileSize: 5 * 1024 * 1024, // 5 MB max
  },
  fileFilter: (
    _req: unknown,
    file: { mimetype: string },
    cb: (error: Error | null, acceptFile?: boolean) => void,
  ) => {
    const mime = file.mimetype?.toLowerCase();
    if (mime && ALLOWED_IMAGE_MIME_TYPES.has(mime)) {
      cb(null, true);
    } else {
      cb(
        new AppError(
          "Only image files (JPEG, PNG, WEBP, HEIC, HEIF) are allowed",
          400,
        ),
      );
    }
  },
});

export const audioUploadMiddleware = multer({
  storage,
  limits: {
    fileSize: 10 * 1024 * 1024, // 10 MB max
  },
  fileFilter: (
    _req: unknown,
    file: { mimetype: string },
    cb: (error: Error | null, acceptFile?: boolean) => void,
  ) => {
    const mime = file.mimetype?.toLowerCase();
    if (
      mime &&
      (mime.startsWith("audio/") || ALLOWED_AUDIO_EXTRA_MIME_TYPES.has(mime))
    ) {
      cb(null, true);
    } else {
      cb(
        new AppError(
          "Only audio files (MP3, WAV, AAC, M4A, OGG, WEBM) are allowed",
          400,
        ),
      );
    }
  },
});

export class CloudinaryService {
  /**
   * Uploads an image buffer directly to Cloudinary in the safora/hazards folder.
   */
  static async uploadHazardPhoto(
    buffer: Buffer,
    filename = "hazard-evidence",
  ): Promise<{ url: string; publicId: string }> {
    const isValidImage = ALLOWED_HAZARD_MAGIC_MIMES.some((m) =>
      matchesMediaMagicBytes(buffer, m),
    );
    if (!isValidImage) {
      throw new AppError(
        "Invalid or unsupported image file content (expected JPEG, PNG, WEBP, HEIC, or HEIF)",
        400,
      );
    }
    const safeBase = sanitizePublicId(filename);
    const uniqueSuffix = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      const uploadStream = cloudinary.uploader.upload_stream(
        {
          folder: "safora/hazards",
          public_id: `${safeBase}-${uniqueSuffix}`,
          transformation: [
            { width: 1200, height: 1200, crop: "limit" },
            { quality: "auto:good", fetch_format: "auto" },
          ],
        },
        (error, result) => {
          if (error || !result) {
            return reject(
              new AppError(
                `Cloudinary photo upload failed: ${error?.message || "Unknown error"}`,
                500,
              ),
            );
          }
          resolve({
            url: result.secure_url,
            publicId: result.public_id,
          });
        },
      );

      uploadStream.end(buffer);
    });
  }

  /**
   * Uploads an audio buffer directly to Cloudinary in the safora/sos_audio folder
   * using an unguessable UUID and authenticated access type to prevent enumeration.
   */
  static async uploadAudioEvidence(
    buffer: Buffer,
    _filename = "sos-evidence",
  ): Promise<{ url: string; publicId: string }> {
    const isValidAudio = ALLOWED_AUDIO_MAGIC_MIMES.some((m) =>
      matchesMediaMagicBytes(buffer, m),
    );
    if (!isValidAudio) {
      throw new AppError(
        "Invalid or unsupported audio file content (expected WAV, MP3, M4A/MP4, OGG, WEBM, or AAC)",
        400,
      );
    }
    const audioUuid = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      const uploadStream = cloudinary.uploader.upload_stream(
        {
          resource_type: "video", // Cloudinary stores audio under video resource_type
          folder: "safora/sos_audio",
          public_id: audioUuid,
          type: "authenticated",
        },
        (error, result) => {
          if (error || !result) {
            return reject(
              new AppError(
                `Cloudinary audio upload failed: ${error?.message || "Unknown error"}`,
                500,
              ),
            );
          }
          const signedUrl = cloudinary.url(result.public_id, {
            resource_type: "video",
            type: "authenticated",
            sign_url: true,
            secure: true,
            format: result.format,
          });
          resolve({
            url: signedUrl || result.secure_url,
            publicId: result.public_id,
          });
        },
      );

      uploadStream.end(buffer);
    });
  }

  /**
   * Extracts a Cloudinary public_id (without signature, version, or file extension)
   * from a stored SOS audio URL in /safora/sos_audio/.
   */
  static extractAudioPublicId(
    rawUrl: string,
  ): { publicId: string; deliveryType: "authenticated" | "upload" } | null {
    if (!rawUrl || typeof rawUrl !== "string") return null;
    try {
      const parsed = new URL(rawUrl);
      if (parsed.hostname !== "res.cloudinary.com") return null;
      const pathname = decodeURIComponent(parsed.pathname);
      const deliveryType: "authenticated" | "upload" = pathname.includes(
        "/video/authenticated/",
      )
        ? "authenticated"
        : "upload";
      const match = pathname.match(
        /(safora\/sos_audio\/.+?)(?:\.(?:m4a|mp3|wav|ogg|webm|aac|mp4|flac))?$/i,
      );
      if (!match || !match[1]) return null;
      return { publicId: match[1], deliveryType };
    } catch {
      return null;
    }
  }

  /**
   * Best-effort deletion of a Cloudinary SOS audio evidence file.
   * Never throws so missing assets cannot block GDPR/DPDP account deletion.
   */
  static async deleteAudioByUrl(rawUrl: string): Promise<boolean> {
    const parsed = this.extractAudioPublicId(rawUrl);
    if (!parsed) return false;
    try {
      const res = await cloudinary.uploader.destroy(parsed.publicId, {
        resource_type: "video",
        type: parsed.deliveryType,
        invalidate: true,
      });
      if (res?.result === "ok") {
        return true;
      }
      // Try alternate delivery type in case legacy asset used upload/authenticated
      const altType =
        parsed.deliveryType === "authenticated" ? "upload" : "authenticated";
      const altRes = await cloudinary.uploader.destroy(parsed.publicId, {
        resource_type: "video",
        type: altType,
        invalidate: true,
      });
      return altRes?.result === "ok";
    } catch (err) {
      console.warn(
        `[Cloudinary] Best-effort audio delete failed for ${parsed.publicId}:`,
        err instanceof Error ? err.message : String(err),
      );
      return false;
    }
  }

  /**
   * V2 Phase 7 (CHT-3): Authenticated chat media upload (images <= 500 KB, voice <= 1 MB).
   * Returns short-lived signed URLs generated via getSignedChatMediaUrl().
   */
  static async uploadChatMedia(
    buffer: Buffer,
    mimeType: string,
    ownerId: number,
  ): Promise<{
    publicId: string;
    resourceType: "image" | "video";
    format: string;
    bytes: number;
    url: string;
  }> {
    const normalizedMime = mimeType.toLowerCase();
    const isImage =
      normalizedMime === "image/jpeg" ||
      normalizedMime === "image/png" ||
      normalizedMime === "image/webp";
    const isVoice =
      normalizedMime === "audio/aac" ||
      normalizedMime === "audio/ogg" ||
      normalizedMime === "audio/m4a" ||
      normalizedMime === "audio/mp4" ||
      normalizedMime === "audio/x-m4a";

    if (!isImage && !isVoice) {
      throw new AppError(
        "Unsupported chat media type. Allowed: JPEG, PNG, WEBP, AAC, OGG, M4A.",
        400,
      );
    }
    if (isImage && buffer.length > 500 * 1024) {
      throw new AppError("Chat images must be 500 KB or smaller.", 400);
    }
    if (isVoice && buffer.length > 1024 * 1024) {
      throw new AppError("Voice notes must be 1 MB or smaller.", 400);
    }

    // Magic-byte validation to block disguised executable/arbitrary uploads
    const magicOk = matchesMediaMagicBytes(buffer, normalizedMime);
    if (!magicOk) {
      throw new AppError(
        "Uploaded file content does not match declared media type.",
        400,
      );
    }

    const resourceType: "image" | "video" = isImage ? "image" : "video";
    const uniqueId = `u${ownerId}-${crypto.randomUUID()}`;
    return new Promise((resolve, reject) => {
      const uploadStream = cloudinary.uploader.upload_stream(
        {
          folder: "safora/chat_media",
          public_id: uniqueId,
          resource_type: resourceType,
          type: "authenticated",
          ...(isImage
            ? { transformation: [{ width: 1280, height: 1280, crop: "limit" }] }
            : {}),
        },
        (error, result) => {
          if (error || !result) {
            return reject(
              new AppError(
                `Chat media upload failed: ${error?.message || "Unknown error"}`,
                500,
              ),
            );
          }
          const fmt = result.format || (isImage ? "jpg" : "m4a");
          const signedUrl = this.getSignedChatMediaUrl(
            result.public_id,
            resourceType,
            fmt,
          );
          resolve({
            publicId: result.public_id,
            resourceType,
            format: fmt,
            bytes: buffer.length,
            url: signedUrl,
          });
        },
      );
      uploadStream.end(buffer);
    });
  }

  static getSignedChatMediaUrl(
    publicId: string,
    resourceType: "image" | "video" = "image",
    format?: string,
    ttlSeconds = 3600,
  ): string {
    try {
      return cloudinary.url(publicId, {
        resource_type: resourceType,
        type: "authenticated",
        sign_url: true,
        secure: true,
        format,
        expires_at: Math.floor(Date.now() / 1000) + ttlSeconds,
      });
    } catch {
      return "";
    }
  }

  static async deleteChatMedia(
    publicId: string,
    resourceType: "image" | "video" = "image",
  ): Promise<boolean> {
    if (!publicId) return false;
    try {
      const res = await cloudinary.uploader.destroy(publicId, {
        resource_type: resourceType,
        type: "authenticated",
        invalidate: true,
      });
      return res?.result === "ok";
    } catch (err) {
      console.warn(
        `[Cloudinary] Best-effort chat media delete failed for ${publicId}:`,
        err instanceof Error ? err.message : String(err),
      );
      return false;
    }
  }

  /**
   * Uploads a profile avatar image buffer to Cloudinary in safora/avatars.
   * Enforces <= 1 MB size and JPEG/PNG/WEBP magic-byte verification.
   */
  static async uploadAvatar(
    buffer: Buffer,
    userId: number | string,
    declaredMime?: string,
  ): Promise<{ url: string; publicId: string }> {
    if (!buffer || buffer.length === 0) {
      throw new AppError("Avatar image file is required.", 400);
    }
    if (buffer.length > 1024 * 1024) {
      throw new AppError("Profile photo must be 1 MB or smaller.", 400);
    }

    const normalizedMime = declaredMime?.toLowerCase().trim();
    if (normalizedMime && !ALLOWED_AVATAR_MIME_TYPES.has(normalizedMime)) {
      throw new AppError(
        "Only JPEG, PNG, or WEBP profile photos are allowed.",
        400,
      );
    }

    const magicOk = normalizedMime
      ? matchesMediaMagicBytes(buffer, normalizedMime)
      : Boolean(detectAllowedAvatarMime(buffer));
    if (!magicOk) {
      throw new AppError(
        "Uploaded file content is not a valid JPEG, PNG, or WEBP image.",
        400,
      );
    }

    const uniqueId = `u${userId}-${crypto.randomUUID()}`;
    return new Promise((resolve, reject) => {
      const uploadStream = cloudinary.uploader.upload_stream(
        {
          folder: "safora/avatars",
          public_id: uniqueId,
          resource_type: "image",
          transformation: [
            { width: 400, height: 400, crop: "fill", gravity: "face" },
            { quality: "auto:good", fetch_format: "auto" },
          ],
        },
        (error, result) => {
          if (error || !result) {
            return reject(
              new AppError(
                `Profile photo upload failed: ${error?.message || "Unknown error"}`,
                500,
              ),
            );
          }
          resolve({
            url: result.secure_url,
            publicId: result.public_id,
          });
        },
      );
      uploadStream.end(buffer);
    });
  }

  /**
   * Best-effort deletion of a profile avatar from Cloudinary.
   */
  static async deleteAvatar(publicId: string): Promise<boolean> {
    if (!publicId) return false;
    try {
      const res = await cloudinary.uploader.destroy(publicId, {
        resource_type: "image",
        invalidate: true,
      });
      return res?.result === "ok";
    } catch (err) {
      console.warn(
        `[Cloudinary] Best-effort avatar delete failed for ${publicId}:`,
        err instanceof Error ? err.message : String(err),
      );
      return false;
    }
  }
}

export const avatarUploadMiddleware = multer({
  storage,
  limits: {
    fileSize: 1024 * 1024, // 1 MB max
  },
  fileFilter: (
    _req: unknown,
    file: { mimetype: string },
    cb: (error: Error | null, acceptFile?: boolean) => void,
  ) => {
    const mime = file.mimetype?.toLowerCase();
    if (mime && ALLOWED_AVATAR_MIME_TYPES.has(mime)) {
      cb(null, true);
    } else {
      cb(
        new AppError(
          "Only JPEG, PNG, or WEBP profile photos (<=1 MB) are allowed.",
          400,
        ),
      );
    }
  },
});

export const chatMediaUploadMiddleware = multer({
  storage,
  limits: {
    fileSize: 1024 * 1024, // 1 MB hard cap (images enforced at 500 KB in uploadChatMedia)
  },
  fileFilter: (
    _req: unknown,
    file: { mimetype: string },
    cb: (error: Error | null, acceptFile?: boolean) => void,
  ) => {
    const mime = file.mimetype?.toLowerCase();
    const allowed = new Set([
      "image/jpeg",
      "image/png",
      "image/webp",
      "audio/aac",
      "audio/ogg",
      "audio/m4a",
      "audio/mp4",
      "audio/x-m4a",
    ]);
    if (mime && allowed.has(mime)) {
      cb(null, true);
    } else {
      cb(
        new AppError(
          "Only JPEG, PNG, WEBP images (<=500 KB) or AAC/OGG/M4A voice notes (<=1 MB) are allowed.",
          400,
        ),
      );
    }
  },
});
