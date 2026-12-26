// Zero-dependency pure-TypeScript JPEG APP1 EXIF parser & sanity evaluator (MAP-9e)

export interface ExifInfo {
  hasExif: boolean;
  lat?: number;
  lng?: number;
  takenAt?: string;
}

export interface ExifSanityResult {
  flagged: boolean;
  warning: string | null;
  distanceKm: number | null;
  ageDays: number | null;
}

const MAX_EXIF_DISTANCE_KM = 5;
const MAX_EXIF_AGE_DAYS = 7;

function haversineKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
}

function readU16(buf: Buffer, offset: number, littleEndian: boolean): number | null {
  if (offset < 0 || offset + 2 > buf.length) return null;
  return littleEndian ? buf.readUInt16LE(offset) : buf.readUInt16BE(offset);
}

function readU32(buf: Buffer, offset: number, littleEndian: boolean): number | null {
  if (offset < 0 || offset + 4 > buf.length) return null;
  return littleEndian ? buf.readUInt32LE(offset) : buf.readUInt32BE(offset);
}

function readAscii(buf: Buffer, offset: number, length: number): string | null {
  if (offset < 0 || length < 0 || offset + length > buf.length) return null;
  return buf.toString("ascii", offset, offset + length).replace(/\0.*$/, "").trim();
}

function readRational(
  buf: Buffer,
  offset: number,
  littleEndian: boolean,
): number | null {
  const num = readU32(buf, offset, littleEndian);
  const den = readU32(buf, offset + 4, littleEndian);
  if (num === null || den === null || den === 0) return null;
  return num / den;
}

function readGpsCoord(
  buf: Buffer,
  tiffStart: number,
  valueOffset: number,
  littleEndian: boolean,
  ref: string | null,
): number | undefined {
  const pos = tiffStart + valueOffset;
  const deg = readRational(buf, pos, littleEndian);
  const min = readRational(buf, pos + 8, littleEndian);
  const sec = readRational(buf, pos + 16, littleEndian);
  if (deg === null || min === null || sec === null) return undefined;

  let decimal = deg + min / 60 + sec / 3600;
  if (!Number.isFinite(decimal)) return undefined;
  const upperRef = (ref || "").toUpperCase();
  if (upperRef === "S" || upperRef === "W") {
    decimal = -decimal;
  }
  return decimal;
}

function parseExifDate(raw: string | null): string | undefined {
  if (!raw) return undefined;
  // Standard EXIF format: "YYYY:MM:DD HH:MM:SS"
  const m = /^(\d{4}):(\d{2}):(\d{2})\s+(\d{2}):(\d{2}):(\d{2})/.exec(raw);
  if (!m) return undefined;
  const iso = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z`;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return undefined;
  return new Date(ms).toISOString();
}

function parseGpsIfd(
  buf: Buffer,
  tiffStart: number,
  ifdOffset: number,
  tiffEnd: number,
  littleEndian: boolean,
): { lat?: number; lng?: number } {
  const absIfd = tiffStart + ifdOffset;
  if (absIfd < tiffStart || absIfd + 2 > tiffEnd) return {};
  const count = readU16(buf, absIfd, littleEndian);
  if (count === null || count > 256) return {};

  let latRef: string | null = null;
  let lngRef: string | null = null;
  let latValOffset: number | null = null;
  let lngValOffset: number | null = null;

  for (let i = 0; i < count; i++) {
    const entry = absIfd + 2 + i * 12;
    if (entry + 12 > tiffEnd) break;
    const tag = readU16(buf, entry, littleEndian);
    const type = readU16(buf, entry + 2, littleEndian);
    const numValues = readU32(buf, entry + 4, littleEndian);
    if (tag === null || type === null || numValues === null) continue;

    // ASCII (type 2) ref stored inline in bytes 8..11
    if (tag === 0x0001 && type === 2) {
      latRef = readAscii(buf, entry + 8, Math.min(4, numValues));
    } else if (tag === 0x0003 && type === 2) {
      lngRef = readAscii(buf, entry + 8, Math.min(4, numValues));
    } else if (tag === 0x0002 && type === 5 && numValues >= 3) {
      latValOffset = readU32(buf, entry + 8, littleEndian);
    } else if (tag === 0x0004 && type === 5 && numValues >= 3) {
      lngValOffset = readU32(buf, entry + 8, littleEndian);
    }
  }

  const lat =
    latValOffset !== null && tiffStart + latValOffset + 24 <= tiffEnd
      ? readGpsCoord(buf, tiffStart, latValOffset, littleEndian, latRef)
      : undefined;
  const lng =
    lngValOffset !== null && tiffStart + lngValOffset + 24 <= tiffEnd
      ? readGpsCoord(buf, tiffStart, lngValOffset, littleEndian, lngRef)
      : undefined;

  const validLat =
    lat !== undefined && lat >= -90 && lat <= 90 ? Number(lat.toFixed(6)) : undefined;
  const validLng =
    lng !== undefined && lng >= -180 && lng <= 180 ? Number(lng.toFixed(6)) : undefined;

  return {
    ...(validLat !== undefined && validLng !== undefined
      ? { lat: validLat, lng: validLng }
      : {}),
  };
}

function parseExifSubIfd(
  buf: Buffer,
  tiffStart: number,
  ifdOffset: number,
  tiffEnd: number,
  littleEndian: boolean,
): { takenAt?: string } {
  const absIfd = tiffStart + ifdOffset;
  if (absIfd < tiffStart || absIfd + 2 > tiffEnd) return {};
  const count = readU16(buf, absIfd, littleEndian);
  if (count === null || count > 512) return {};

  for (let i = 0; i < count; i++) {
    const entry = absIfd + 2 + i * 12;
    if (entry + 12 > tiffEnd) break;
    const tag = readU16(buf, entry, littleEndian);
    const type = readU16(buf, entry + 2, littleEndian);
    const numValues = readU32(buf, entry + 4, littleEndian);
    if (tag === 0x9003 && type === 2 && numValues && numValues >= 19) {
      const valOff = readU32(buf, entry + 8, littleEndian);
      if (valOff !== null && tiffStart + valOff + numValues <= tiffEnd) {
        const raw = readAscii(buf, tiffStart + valOff, Math.min(32, numValues));
        const parsed = parseExifDate(raw);
        if (parsed) return { takenAt: parsed };
      }
    }
  }
  return {};
}

/**
 * Parses JPEG APP1 EXIF metadata for GPS lat/lng and DateTimeOriginal.
 * Never throws on malformed, truncated, PNG, WebP, or empty buffers.
 */
export function parseJpegExif(buffer: Buffer): ExifInfo {
  try {
    if (!Buffer.isBuffer(buffer) || buffer.length < 16) {
      return { hasExif: false };
    }
    // Verify JPEG SOI marker (0xFF 0xD8)
    if (buffer[0] !== 0xff || buffer[1] !== 0xd8) {
      return { hasExif: false };
    }

    let offset = 2;
    while (offset + 4 <= buffer.length) {
      if (buffer[offset] !== 0xff) {
        return { hasExif: false };
      }
      // Skip fill bytes (0xFF)
      while (offset < buffer.length && buffer[offset] === 0xff) {
        offset++;
      }
      if (offset >= buffer.length) break;
      const marker = buffer[offset++];
      // Stop at Start of Scan (0xDA) or End of Image (0xD9)
      if (marker === 0xda || marker === 0xd9) break;
      // Standalone markers without length
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;

      if (offset + 2 > buffer.length) break;
      const segLen = buffer.readUInt16BE(offset);
      if (segLen < 2 || offset + segLen > buffer.length) break;

      const segDataStart = offset + 2;
      const segEnd = offset + segLen;

      // APP1 marker (0xE1) with "Exif\0\0" header
      if (
        marker === 0xe1 &&
        segEnd - segDataStart >= 14 &&
        buffer.toString("ascii", segDataStart, segDataStart + 4) === "Exif" &&
        buffer[segDataStart + 4] === 0 &&
        buffer[segDataStart + 5] === 0
      ) {
        const tiffStart = segDataStart + 6;
        const endianMark = buffer.toString("ascii", tiffStart, tiffStart + 2);
        const littleEndian =
          endianMark === "II" ? true : endianMark === "MM" ? false : null;
        if (littleEndian === null) {
          return { hasExif: false };
        }
        const magic = readU16(buffer, tiffStart + 2, littleEndian);
        if (magic !== 42) {
          return { hasExif: false };
        }
        const ifd0Offset = readU32(buffer, tiffStart + 4, littleEndian);
        if (ifd0Offset === null || tiffStart + ifd0Offset + 2 > segEnd) {
          return { hasExif: false };
        }

        const absIfd0 = tiffStart + ifd0Offset;
        const entryCount = readU16(buffer, absIfd0, littleEndian);
        if (entryCount === null || entryCount > 512) {
          return { hasExif: false };
        }

        let exifSubIfdOffset: number | null = null;
        let gpsIfdOffset: number | null = null;
        let fallbackDateTime: string | undefined;

        for (let i = 0; i < entryCount; i++) {
          const entry = absIfd0 + 2 + i * 12;
          if (entry + 12 > segEnd) break;
          const tag = readU16(buffer, entry, littleEndian);
          const type = readU16(buffer, entry + 2, littleEndian);
          const numValues = readU32(buffer, entry + 4, littleEndian);
          if (tag === 0x8769) {
            exifSubIfdOffset = readU32(buffer, entry + 8, littleEndian);
          } else if (tag === 0x8825) {
            gpsIfdOffset = readU32(buffer, entry + 8, littleEndian);
          } else if (tag === 0x0132 && type === 2 && numValues && numValues >= 19) {
            const valOff = readU32(buffer, entry + 8, littleEndian);
            if (valOff !== null && tiffStart + valOff + numValues <= segEnd) {
              fallbackDateTime = parseExifDate(
                readAscii(buffer, tiffStart + valOff, Math.min(32, numValues)),
              );
            }
          }
        }

        const gps =
          gpsIfdOffset !== null
            ? parseGpsIfd(buffer, tiffStart, gpsIfdOffset, segEnd, littleEndian)
            : {};
        const sub =
          exifSubIfdOffset !== null
            ? parseExifSubIfd(
                buffer,
                tiffStart,
                exifSubIfdOffset,
                segEnd,
                littleEndian,
              )
            : {};

        const takenAt = sub.takenAt ?? fallbackDateTime;
        return {
          hasExif: true,
          ...(gps.lat !== undefined && gps.lng !== undefined
            ? { lat: gps.lat, lng: gps.lng }
            : {}),
          ...(takenAt ? { takenAt } : {}),
        };
      }

      offset = segEnd;
    }

    return { hasExif: false };
  } catch {
    return { hasExif: false };
  }
}

/**
 * Evaluates EXIF sanity against the submitted report coordinates and current time.
 * Flags (without rejecting) if photo GPS is > 5 km away OR timestamp is > 7 days old.
 */
export function evaluateExifSanity(
  exif: ExifInfo | null | undefined,
  reportLat: number,
  reportLng: number,
  nowMs = Date.now(),
): ExifSanityResult {
  if (!exif || !exif.hasExif) {
    return { flagged: false, warning: null, distanceKm: null, ageDays: null };
  }

  const reasons: string[] = [];
  let distanceKm: number | null = null;
  let ageDays: number | null = null;

  if (
    typeof exif.lat === "number" &&
    typeof exif.lng === "number" &&
    Number.isFinite(exif.lat) &&
    Number.isFinite(exif.lng) &&
    Number.isFinite(reportLat) &&
    Number.isFinite(reportLng)
  ) {
    distanceKm = Number(
      haversineKm(exif.lat, exif.lng, reportLat, reportLng).toFixed(2),
    );
    if (distanceKm > MAX_EXIF_DISTANCE_KM) {
      reasons.push(
        `Photo GPS is ${distanceKm} km from the reported location`,
      );
    }
  }

  if (typeof exif.takenAt === "string") {
    const takenMs = Date.parse(exif.takenAt);
    if (Number.isFinite(takenMs)) {
      const diffDays = (nowMs - takenMs) / (1000 * 60 * 60 * 24);
      if (diffDays >= 0) {
        ageDays = Number(diffDays.toFixed(1));
        if (diffDays > MAX_EXIF_AGE_DAYS) {
          reasons.push(`Photo appears to be ${Math.floor(diffDays)} days old`);
        }
      }
    }
  }

  return {
    flagged: reasons.length > 0,
    warning: reasons.length > 0 ? reasons.join("; ") : null,
    distanceKm,
    ageDays,
  };
}
