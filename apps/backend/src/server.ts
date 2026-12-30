import http from "http";
import { Server as SocketIOServer } from "socket.io";
import { initSentry, captureBackendException, flushSentry } from "./config/sentry";
import { app } from "./app";

// Initialize Sentry early when SENTRY_DSN is configured (safe no-op otherwise)
initSentry();
import { initDatabase, pool } from "./config/database";
import { runSystemDiagnostics } from "./config/diagnostics";
import { SystemLogService } from "./services/systemLogService";
import { setupJourneySockets } from "./sockets/journeySocket";
import { WatchdogService } from "./services/watchdogService";
import { AudioStitcherService } from "./services/audioStitcherService";
import { MailService } from "./mail/mailService";

const PORT = process.env.PORT || 5000;

const server = http.createServer(app);

const allowedOrigins = [
  "https://safora-admin.onrender.com",
  "http://localhost:5173",
  "http://localhost:3000",
  ...(process.env.ALLOWED_ORIGINS
    ? process.env.ALLOWED_ORIGINS.split(",").map((o) => o.trim())
    : []),
];

const io = new SocketIOServer(server, {
  maxHttpBufferSize: 1e7, // 10MB to support base64 live audio streaming chunks without disconnection
  pingTimeout: 30000,
  cors: {
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.includes(origin)) {
        callback(null, true);
      } else {
        callback(new Error(`Socket CORS origin not allowed: ${origin}`));
      }
    },
    methods: ["GET", "POST", "PATCH", "DELETE"],
    credentials: true,
  },
});

// Attach standard journey & SOS socket event handlers
setupJourneySockets(io);

// Server startup and database bootstrap
async function startServer(): Promise<void> {
  // Initialize PostGIS schema, geography columns, and GiST indexes before listening
  try {
    await initDatabase();
  } catch (dbErr) {
    console.warn(
      "[WARN] Database initialization deferred (will retry on incoming requests):",
      dbErr,
    );
  }

  // Initialize server-side deviation watchdog before accepting traffic
  try {
    await WatchdogService.initialize();
    WatchdogService.startTick();
  } catch (watchdogErr) {
    console.warn("[WARN] Watchdog initialization deferred:", watchdogErr);
  }

  // Start event-driven transactional email outbox worker (zero idle DB polling)
  MailService.startWorker();

  server.listen(PORT, async () => {
    console.log(`[INFO] SAFORA Server running on port ${PORT}`);
    console.log(`[INFO] Health check: http://localhost:${PORT}/api/health`);
    console.log(
      `[INFO] Diagnostics:  http://localhost:${PORT}/api/diagnostics`,
    );
    console.log(`[INFO] Auth API:     http://localhost:${PORT}/api/auth`);
    console.log(`[INFO] Reports API:  http://localhost:${PORT}/api/reports`);
    console.log(`[INFO] Journeys API: http://localhost:${PORT}/api/journeys`);
    console.log(`[INFO] SOS API:      http://localhost:${PORT}/api/sos`);

    // Run startup system diagnostics asynchronously after server is listening
    try {
      await runSystemDiagnostics();
    } catch (diagErr) {
      console.warn("[WARN] Background system diagnostics deferred:", diagErr);
    }
  });
}

// Graceful Shutdown
let isShuttingDown = false;
function handleShutdown(signal: string): void {
  if (isShuttingDown) return;
  isShuttingDown = true;
  console.log(`[INFO] Received ${signal}. Gracefully closing server...`);
  WatchdogService.stopTick();
  MailService.stopWorker();
  AudioStitcherService.clearAllSessions();

  const forceExitTimer = setTimeout(() => {
    console.error("[ERROR] Forced shutdown after timeout.");
    process.exit(1);
  }, 10000);
  forceExitTimer.unref();

  io.close(() => {
    server.close(async () => {
      try {
        await MailService.waitForIdle();
      } catch {}
      await flushSentry(1500);
      try {
        await pool.end();
      } catch (poolErr) {
        console.warn("[WARN] Error closing database pool:", poolErr);
      }
      clearTimeout(forceExitTimer);
      console.log("[INFO] HTTP server and database pool closed.");
      process.exit(0);
    });
  });
}

process.on("SIGTERM", () => handleShutdown("SIGTERM"));
process.on("SIGINT", () => handleShutdown("SIGINT"));

process.on("unhandledRejection", (reason: any) => {
  const msg = reason instanceof Error ? reason.message : String(reason);
  const stack = reason instanceof Error ? reason.stack : undefined;
  console.error("[CRASH UNHANDLED REJECTION]", reason);
  SystemLogService.recordLog("CRASH", "process.unhandledRejection", msg, stack);
  captureBackendException(reason, { source: "process.unhandledRejection" });
});

process.on("uncaughtException", (error: Error) => {
  console.error("[CRASH UNCAUGHT EXCEPTION]", error);
  SystemLogService.recordLog(
    "CRASH",
    "process.uncaughtException",
    error.message,
    error.stack,
  );
  captureBackendException(error, { source: "process.uncaughtException" });
  flushSentry(1500).finally(() => process.exit(1));
});

startServer().catch((err) => {
  console.error("[FATAL] Server startup failed:", err);
  process.exit(1);
});

export { server, io };
