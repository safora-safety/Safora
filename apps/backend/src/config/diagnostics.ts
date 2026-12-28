import dotenv from "dotenv";
dotenv.config();

import dns from "dns";
try {
  dns.setDefaultResultOrder("ipv4first");
} catch {
  // Ignore if not supported
}

import https from "https";
import { v2 as cloudinary } from "cloudinary";
import { initializeApp, getApps, getApp, cert } from "firebase-admin/app";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { Pool } = require("pg");
import { MailService } from "../mail/mailService";

export interface ServiceStatus {
  database: {
    connected: boolean;
    postgis: boolean;
    message: string;
    version?: string;
  };
  cloudinary: { connected: boolean; message: string; cloudName?: string };
  firebase: { initialized: boolean; message: string; projectId?: string };
  mapTiler: { valid: boolean; message: string };
  nominatim: { reachable: boolean; message: string };
  emailQuota?: {
    sentTodayUtc: number;
    dailyCap: number;
    warnThreshold: number;
    warningActive: boolean;
    capReached: boolean;
    queuedCount: number;
  } | null;
}

// Helper: HTTPS GET as Promise
function httpsGet(
  url: string,
  customHeaders: Record<string, string> = {},
): Promise<{ statusCode: number; body: string }> {
  return new Promise((resolve, reject) => {
    const urlObj = new URL(url);
    const options = {
      hostname: urlObj.hostname,
      path: urlObj.pathname + urlObj.search,
      headers: {
        "User-Agent":
          "Safora-Safety-App/1.0 (contact: safora.safety@gmail.com)",
        ...customHeaders,
      },
    };
    const req = https.get(options, (res) => {
      let data = "";
      res.on("data", (chunk) => {
        data += chunk;
      });
      res.on("end", () =>
        resolve({ statusCode: res.statusCode || 0, body: data }),
      );
    });
    req.setTimeout(5000, () => {
      req.destroy(new Error("Request timed out after 5s"));
    });
    req.on("error", reject);
  });
}

type DbTestResult =
  | { success: true; postgisVersion: string | null }
  | { success: false; error: string };

function parseConnStr(connStr: string) {
  try {
    const url = new URL(connStr);
    return {
      host: url.hostname,
      port: url.port ? parseInt(url.port, 10) : 5432,
      user: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password),
      database: url.pathname ? url.pathname.replace(/^\//, "") : undefined,
    };
  } catch {
    return null;
  }
}

async function resolveHostForDiag(host: string): Promise<string> {
  if (
    process.env.USE_PUBLIC_DNS_FALLBACK !== "true" ||
    !host ||
    host === "localhost" ||
    host === "127.0.0.1" ||
    /^\d+\.\d+\.\d+\.\d+$/.test(host) ||
    !/^[a-zA-Z0-9.-]+$/.test(host)
  ) {
    return host;
  }

  let timeoutId: NodeJS.Timeout | undefined;
  try {
    const resolver = new dns.promises.Resolver();
    resolver.setServers(["8.8.8.8", "1.1.1.1", "8.8.4.4"]);
    const addresses = await Promise.race([
      resolver.resolve4(host),
      new Promise<string[]>((_resolve, reject) => {
        timeoutId = setTimeout(() => reject(new Error("DNS timeout")), 3000);
      }),
    ]);
    if (addresses.length > 0) {
      return addresses[0];
    }
  } catch {
    // Ignore lookup error and fall back to system DNS
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }

  return host;
}

// Helper: Test PostgreSQL connection
async function testDbConnection(
  connectionString: string,
): Promise<DbTestResult> {
  const parsed = parseConnStr(connectionString);
  const originalHost = parsed?.host || "database";
  const targetHost = await resolveHostForDiag(originalHost);

  const rejectUnauthorized = process.env.DB_SSL_REJECT_UNAUTHORIZED !== "false";

  // Neon compute instances suspend after 5m of inactivity. Allow up to 25s for cold starts.
  const attemptConnect = async (
    timeoutMs: number,
  ): Promise<{ success: true; postgisVersion: string | null }> => {
    const pool = parsed
      ? new Pool({
          host: targetHost,
          port: parsed.port,
          user: parsed.user,
          password: parsed.password,
          database: parsed.database,
          ssl: {
            rejectUnauthorized,
            servername: originalHost,
          },
          connectionTimeoutMillis: timeoutMs,
        })
      : new Pool({
          connectionString,
          ssl: { rejectUnauthorized },
          connectionTimeoutMillis: timeoutMs,
        });

    try {
      const client = await pool.connect();
      try {
        await client.query("CREATE EXTENSION IF NOT EXISTS postgis;");
      } catch {
        // Non-superuser safe fallback
      }

      const postgisCheck = await client.query(
        "SELECT extversion FROM pg_extension WHERE extname = 'postgis';",
      );

      client.release();
      await pool.end();

      const postgisVersion =
        postgisCheck.rows.length > 0 ? postgisCheck.rows[0].extversion : null;
      return { success: true, postgisVersion };
    } catch (err: unknown) {
      await pool.end().catch(() => {});
      throw err;
    }
  };

  try {
    return await attemptConnect(25000);
  } catch {
    // Retry once in case Neon was waking up from idle
    try {
      await new Promise((res) => setTimeout(res, 2000));
      return await attemptConnect(20000);
    } catch (retryErr: unknown) {
      const errorMsg =
        retryErr instanceof Error ? retryErr.message : String(retryErr);
      return { success: false, error: errorMsg };
    }
  }
}

// In-memory cache for Nominatim to respect OSM's 1 req/sec policy and avoid 429
let cachedNominatimStatus: {
  timestamp: number;
  reachable: boolean;
  message: string;
} | null = null;

// Diagnostic Runner
export async function runSystemDiagnostics(): Promise<ServiceStatus> {
  const status: ServiceStatus = {
    database: { connected: false, postgis: false, message: "Not checked" },
    cloudinary: { connected: false, message: "Not checked" },
    firebase: { initialized: false, message: "Not checked" },
    mapTiler: { valid: false, message: "Not checked" },
    nominatim: { reachable: false, message: "Not checked" },
  };

  console.log("[INFO] Running service diagnostics...");

  // ── 1. PostgreSQL + PostGIS ──
  const candidateUrls = [
    process.env.DATABASE_URL,
    process.env.DATABASE_URL_DIRECT,
  ].filter((u): u is string => Boolean(u));

  if (candidateUrls.length === 0) {
    status.database.message = "DATABASE_URL not configured in .env";
  } else {
    const errors: string[] = [];
    for (const url of candidateUrls) {
      const maskedHost = url.split("@")[1]?.split("/")[0] || "unknown";
      const result = await testDbConnection(url);
      if (result.success) {
        status.database.connected = true;
        if (result.postgisVersion) {
          status.database.postgis = true;
          status.database.version = result.postgisVersion;
          status.database.message = `Connected via ${maskedHost} (PostGIS v${result.postgisVersion})`;
        } else {
          status.database.message = `Connected via ${maskedHost}, but PostGIS extension not active`;
        }
        break;
      } else {
        errors.push(`[${maskedHost}]: ${result.error}`);
      }
    }
    if (!status.database.connected) {
      status.database.message = errors.join(" | ");
    }
  }

  // ── 2. Cloudinary ──
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
  const apiKey = process.env.CLOUDINARY_API_KEY;
  const apiSecret = process.env.CLOUDINARY_API_SECRET;

  if (!cloudName || !apiKey || !apiSecret) {
    status.cloudinary.message = "Missing Cloudinary credentials in .env";
  } else {
    try {
      cloudinary.config({
        cloud_name: cloudName,
        api_key: apiKey,
        api_secret: apiSecret,
        secure: true,
      });
      const pingResult = await cloudinary.api.ping();
      if (pingResult && pingResult.status === "ok") {
        status.cloudinary.connected = true;
        status.cloudinary.cloudName = cloudName;
        status.cloudinary.message = `Connected to cloud '${cloudName}'`;
      } else {
        status.cloudinary.message = "Ping returned unexpected response";
      }
    } catch (err: unknown) {
      const errorMsg = err instanceof Error ? err.message : String(err);
      status.cloudinary.message = `Authentication failed: ${errorMsg}`;
    }
  }

  // ── 3. Firebase Admin ──
  const firebaseProjectId = process.env.FIREBASE_PROJECT_ID;
  const firebaseClientEmail = process.env.FIREBASE_CLIENT_EMAIL;
  const firebasePrivateKey = process.env.FIREBASE_PRIVATE_KEY;

  if (!firebaseProjectId || !firebaseClientEmail || !firebasePrivateKey) {
    status.firebase.message =
      "Missing FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, or FIREBASE_PRIVATE_KEY in .env";
  } else {
    try {
      if (getApps().length === 0) {
        initializeApp({
          credential: cert({
            projectId: firebaseProjectId,
            clientEmail: firebaseClientEmail,
            privateKey: firebasePrivateKey.replace(/\\n/g, "\n").trim(),
          }),
          projectId: firebaseProjectId,
        });
      }
      status.firebase.initialized = true;
      const defaultApp = getApp();
      status.firebase.projectId =
        defaultApp.options.projectId || firebaseProjectId;
      status.firebase.message = `Initialized for project '${status.firebase.projectId}'`;
    } catch (err: unknown) {
      const errorMsg = err instanceof Error ? err.message : String(err);
      status.firebase.message = `Initialization failed: ${errorMsg}`;
    }
  }

  // ── 4. MapTiler (Tiles & Styles) ──
  const mapTilerKey = (process.env.MAPTILER_API_KEY || "").trim();
  if (!mapTilerKey) {
    status.mapTiler.message = "MAPTILER_API_KEY not configured in .env";
  } else {
    try {
      const tileUrl = `https://api.maptiler.com/maps/streets-v2/style.json?key=${mapTilerKey}`;
      const res = await httpsGet(tileUrl);
      if (res.statusCode === 200) {
        status.mapTiler.valid = true;
        status.mapTiler.message = `Key valid (streets-v2 style accessible)`;
      } else if (res.statusCode === 403) {
        status.mapTiler.message = "API key rejected (403 Forbidden)";
      } else {
        status.mapTiler.message = `Unexpected status ${res.statusCode}`;
      }
    } catch (err: unknown) {
      const errorMsg = err instanceof Error ? err.message : String(err);
      status.mapTiler.message = `Connection failed: ${errorMsg}`;
    }
  }

  // ── 5. Nominatim (Geocoding) ──
  // OpenStreetMap Nominatim enforces a strict max 1 request/sec rate limit.
  // We cache results for 2 minutes to prevent HTTP 429 from rapid diagnostic runs.
  const NOMINATIM_CACHE_TTL = 120_000; // 2 minutes
  if (
    cachedNominatimStatus &&
    Date.now() - cachedNominatimStatus.timestamp < NOMINATIM_CACHE_TTL
  ) {
    status.nominatim.reachable = cachedNominatimStatus.reachable;
    status.nominatim.message = `${cachedNominatimStatus.message} (cached)`;
  } else {
    try {
      const nominatimUrl =
        "https://nominatim.openstreetmap.org/reverse?lat=30.3165&lon=78.0322&format=json";
      const res = await httpsGet(nominatimUrl);
      if (res.statusCode === 200) {
        const data = JSON.parse(res.body) as { display_name?: string };
        status.nominatim.reachable = true;
        const place = data.display_name
          ? data.display_name.substring(0, 50) + "..."
          : "OK";
        status.nominatim.message = `Reachable (test: ${place})`;
        cachedNominatimStatus = {
          timestamp: Date.now(),
          reachable: true,
          message: status.nominatim.message,
        };
      } else if (res.statusCode === 429) {
        // 429 indicates Nominatim server is reachable and active, but throttled by OSM rate limit
        status.nominatim.reachable = true;
        status.nominatim.message =
          "Reachable (Active - Throttled: 1 req/sec OSM limit)";
        cachedNominatimStatus = {
          timestamp: Date.now(),
          reachable: true,
          message: status.nominatim.message,
        };
      } else if (res.statusCode === 629) {
        // 629 indicates shared cloud IP throttling/block on Nominatim
        status.nominatim.reachable = true;
        status.nominatim.message =
          "Reachable (Throttled / Cloud IP limited: HTTP 629)";
        cachedNominatimStatus = {
          timestamp: Date.now(),
          reachable: true,
          message: status.nominatim.message,
        };
      } else {
        status.nominatim.message = `HTTP ${res.statusCode}`;
      }
    } catch (err: unknown) {
      const errorMsg = err instanceof Error ? err.message : String(err);
      status.nominatim.message = `Unreachable: ${errorMsg}`;
    }
  }

  // ── 6. Email Quota (Brevo daily cap) ──
  if (status.database.connected) {
    try {
      status.emailQuota = await MailService.getQuotaStatus();
    } catch {
      status.emailQuota = null;
    }
  } else {
    status.emailQuota = null;
  }

  // ── Print Terminal Summary ──
  console.log("[INFO] Services status:");
  console.log(
    `[INFO]  Database:    ${status.database.connected && status.database.postgis ? "OK" : "WARN"} - ${status.database.message}`,
  );
  console.log(
    `[INFO]  Cloudinary:  ${status.cloudinary.connected ? "OK" : "FAIL"} - ${status.cloudinary.message}`,
  );
  console.log(
    `[INFO]  Firebase:    ${status.firebase.initialized ? "OK" : "FAIL"} - ${status.firebase.message}`,
  );
  console.log(
    `[INFO]  MapTiler:    ${status.mapTiler.valid ? "OK" : "FAIL"} - ${status.mapTiler.message}`,
  );
  console.log(
    `[INFO]  Nominatim:   ${status.nominatim.reachable ? "OK" : "FAIL"} - ${status.nominatim.message}`,
  );

  return status;
}
