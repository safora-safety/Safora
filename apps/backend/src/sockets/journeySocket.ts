import { Server, Socket } from "socket.io";
import jwt from "jsonwebtoken";
import { UserRepository } from "../repositories/userRepository";
import { JourneyRepository } from "../repositories/journeyRepository";
import { SosRepository } from "../repositories/sosRepository";
import { processSosAudioChunk } from "../services/sosAudioService";

const JWT_SECRET = process.env.JWT_SECRET;

let socketServerInstance: Server | null = null;

function parsePositiveInt(raw: unknown): number | null {
  if (typeof raw === "number") {
    return Number.isSafeInteger(raw) && raw > 0 ? raw : null;
  }
  if (typeof raw === "string" && /^\d+$/.test(raw.trim())) {
    const n = Number(raw.trim());
    return Number.isSafeInteger(n) && n > 0 ? n : null;
  }
  return null;
}

export function disconnectUserSockets(userId: string | number): void {
  if (!socketServerInstance) return;
  socketServerInstance.in(`user:${userId}`).disconnectSockets(true);
}

export function broadcastSosStatus(data: {
  alertId: string | number;
  userId: string | number;
  status: string;
  isTest?: boolean;
}): void {
  if (!socketServerInstance) return;
  const payload = {
    alertId: data.alertId,
    userId: data.userId,
    status: data.status,
    isTest: Boolean(data.isTest),
    timestamp: new Date().toISOString(),
  };
  socketServerInstance.to("staff").emit("sos:status", payload);
  socketServerInstance
    .to(`sos:alert:${data.alertId}`)
    .emit("sos:status", payload);
  socketServerInstance.to(`user:${data.userId}`).emit("sos:status", payload);
}

export function broadcastSosAlert(data: {
  alertId: string | number;
  userId: string | number;
  userName?: string;
  latitude: number;
  longitude: number;
  batteryPercentage?: number;
  audioUrl?: string | null;
  isTest?: boolean;
  source?: string;
  timestamp?: string;
  guardianUserIds?: (string | number)[];
}): void {
  if (socketServerInstance) {
    const payload = {
      ...data,
      isTest: Boolean(data.isTest),
      timestamp: data.timestamp || new Date().toISOString(),
    };

    // 1. Emit to operations staff command center
    socketServerInstance.to("staff").emit("sos:alert", payload);

    // 2. Emit to the user's own personal channel
    socketServerInstance.to(`user:${data.userId}`).emit("sos:alert", payload);

    // 3. Emit specifically to confirmed guardian user channels (SKIP if it's a test drill)
    if (
      !data.isTest &&
      data.guardianUserIds &&
      data.guardianUserIds.length > 0
    ) {
      for (const gid of data.guardianUserIds) {
        socketServerInstance.to(`user:${gid}`).emit("sos:alert", payload);
      }
    }

    console.log(
      `[Socket.IO] Verified SOS broadcast (isTest=${Boolean(data.isTest)}) scoped to 'staff' and ${data.isTest ? 0 : data.guardianUserIds?.length || 0} guardians for user ${data.userId}`,
    );
  }
}

export function broadcastSosAudio(data: {
  alertId: string | number;
  userId: string | number;
  audioUrl: string;
  isTest?: boolean;
  guardianUserIds?: (string | number)[];
}): void {
  if (socketServerInstance) {
    const payload = {
      alertId: data.alertId,
      userId: data.userId,
      audioUrl: data.audioUrl,
      isTest: Boolean(data.isTest),
      timestamp: new Date().toISOString(),
    };

    // 1. Emit audio update to operations staff command center without re-alerting
    socketServerInstance.to("staff").emit("sos:audio", payload);

    // 2. Emit to alert room
    socketServerInstance
      .to(`sos:alert:${data.alertId}`)
      .emit("sos:audio", payload);

    // 3. Emit to user's own channel
    socketServerInstance.to(`user:${data.userId}`).emit("sos:audio", payload);

    // 4. Emit to confirmed guardians (SKIP for test drills)
    if (!data.isTest) {
      const gids = data.guardianUserIds;
      if (!gids || gids.length === 0) {
        SosRepository.findGuardianUserIds(data.userId)
          .then((foundGids) => {
            if (foundGids && foundGids.length > 0 && socketServerInstance) {
              for (const gid of foundGids) {
                socketServerInstance
                  .to(`user:${gid}`)
                  .emit("sos:audio", payload);
              }
            }
          })
          .catch(() => {});
      } else {
        for (const gid of gids) {
          socketServerInstance.to(`user:${gid}`).emit("sos:audio", payload);
        }
      }
    }

    console.log(
      `[Socket.IO] Verified SOS audio attachment broadcast for alert ${data.alertId}`,
    );
  }
}

export function broadcastSosLiveAudioChunk(data: {
  alertId: string | number;
  seq: number;
  totalChunksExpected?: number;
  durationSec?: number;
  mimeType?: string;
  data: string;
  isLast: boolean;
  isTest?: boolean;
  timestamp?: string;
  guardianUserIds?: (string | number)[];
}): void {
  if (socketServerInstance) {
    const payload = {
      alertId: data.alertId,
      seq: data.seq,
      totalChunksExpected: data.totalChunksExpected || 6,
      durationSec: data.durationSec || 5.0,
      mimeType: data.mimeType || "audio/wav",
      data: data.data,
      isLast: Boolean(data.isLast),
      isTest: Boolean(data.isTest),
      timestamp: data.timestamp || new Date().toISOString(),
    };

    // 1. Alert-scoped room (for listeners joined via sos:join)
    socketServerInstance
      .to(`sos:alert:${data.alertId}`)
      .emit("sos:live_audio_chunk", payload);

    // 2. Staff operations command room
    socketServerInstance.to("staff").emit("sos:live_audio_chunk", payload);

    // 3. Registered guardian user personal channels (SKIP for test drills)
    if (
      !data.isTest &&
      data.guardianUserIds &&
      data.guardianUserIds.length > 0
    ) {
      for (const gid of data.guardianUserIds) {
        socketServerInstance
          .to(`user:${gid}`)
          .emit("sos:live_audio_chunk", payload);
      }
    }
  }
}

export function broadcastJourneyLocation(data: {
  journeyId: string | number;
  userId?: string | number;
  walkerName?: string;
  latitude: number;
  longitude: number;
  speed?: number | null;
  battery?: number | null;
  deviated?: boolean;
  timestamp?: string;
  guardianUserIds?: (string | number)[] | null;
}): void {
  if (socketServerInstance) {
    const payload = {
      ...data,
      timestamp: data.timestamp || new Date().toISOString(),
    };

    // 1. Broadcast to journey-scoped room (for walker & subscribed guardians)
    socketServerInstance
      .to(`journey:${data.journeyId}`)
      .emit("journey:location", payload);

    // 2. Broadcast to staff operations radar
    socketServerInstance.to("staff").emit("journey:location", payload);

    // 3. Broadcast to all registered trusted contact guardian channels
    if (data.guardianUserIds && data.guardianUserIds.length > 0) {
      for (const gid of data.guardianUserIds) {
        socketServerInstance
          .to(`user:${gid}`)
          .emit("journey:location", payload);
      }
    }
  }
}

export function broadcastJourneyStarted(data: {
  journeyId: string | number;
  userId: string | number;
  walkerName?: string;
  origin?: any;
  destination?: any;
  plannedRoute?: any;
  guardianUserIds?: (string | number)[] | null;
}): void {
  if (socketServerInstance) {
    const payload = {
      ...data,
      timestamp: new Date().toISOString(),
    };

    socketServerInstance.to("staff").emit("journey:start", payload);

    if (data.guardianUserIds && data.guardianUserIds.length > 0) {
      for (const gid of data.guardianUserIds) {
        socketServerInstance.to(`user:${gid}`).emit("journey:start", payload);
      }
    }
  }
}

export function broadcastJourneyEnded(data: {
  journeyId: string | number;
  userId?: string | number;
  status: "completed" | "cancelled" | "deleted";
  guardianUserIds?: (string | number)[] | null;
}): void {
  if (socketServerInstance) {
    const payload = {
      ...data,
      timestamp: new Date().toISOString(),
    };

    socketServerInstance
      .to(`journey:${data.journeyId}`)
      .emit("journey:ended", payload);
    socketServerInstance.to("staff").emit("journey:ended", payload);

    if (data.guardianUserIds && data.guardianUserIds.length > 0) {
      for (const gid of data.guardianUserIds) {
        socketServerInstance.to(`user:${gid}`).emit("journey:ended", payload);
      }
    }
  }
}

export function setupJourneySockets(io: Server): void {
  socketServerInstance = io;

  // Socket Authentication Middleware
  io.use(async (socket: Socket, next) => {
    try {
      const authHeader =
        socket.handshake.auth?.token || socket.handshake.headers?.authorization;

      if (!authHeader) {
        return next(new Error("Authentication error: No token provided"));
      }

      const token =
        typeof authHeader === "string" && authHeader.startsWith("Bearer ")
          ? authHeader.split(" ")[1]
          : String(authHeader);

      if (!JWT_SECRET) {
        return next(
          new Error("Authentication error: Server secret not configured"),
        );
      }

      const decoded = jwt.verify(token, JWT_SECRET, {
        algorithms: ["HS256"],
      }) as {
        id: number;
        email: string;
        role?: string;
        iat?: number;
      };

      const user = await UserRepository.findById(decoded.id);
      if (!user || user.is_active === false) {
        return next(
          new Error("Authentication error: User inactive or suspended"),
        );
      }

      if (decoded.iat && user.password_changed_at) {
        const changedAtMs = new Date(user.password_changed_at).getTime();
        if (!isNaN(changedAtMs) && decoded.iat * 1000 < changedAtMs - 1000) {
          return next(
            new Error(
              "Authentication error: Session expired due to password change",
            ),
          );
        }
      }

      socket.data.user = {
        id: user.id,
        email: user.email,
        role: user.role,
      };

      next();
    } catch {
      next(new Error("Authentication error: Invalid or expired token"));
    }
  });

  io.on("connection", (socket: Socket) => {
    const user = socket.data.user;
    console.log(
      `[Socket.IO] Authenticated client connected: ${socket.id} (User: ${user?.email})`,
    );

    // 1. Join user's individual room for personal notifications & guardian alerts
    socket.join(`user:${user.id}`);

    // 2. Join staff operations room if admin or moderator
    if (user.role === "admin" || user.role === "moderator") {
      socket.join("staff");
      console.log(`[Socket.IO] User ${user.email} joined 'staff' channel`);
    }

    // Join a scoped room for an active journey session (Owner, accepted Guardian, or Staff only)
    socket.on("journey:join", async (data: { journeyId: string | number }) => {
      const journeyIdNum = parsePositiveInt(data?.journeyId);
      if (!journeyIdNum) return;

      try {
        const journey = await JourneyRepository.findById(journeyIdNum);
        if (!journey) {
          socket.emit("error", { message: "Journey not found" });
          return;
        }

        const isOwner = String(journey.user_id) === String(user.id);
        const isStaff = user.role === "admin" || user.role === "moderator";
        const hasExplicitAllowlist = Array.isArray(journey.trusted_contact_ids);
        const isListedGuardian =
          hasExplicitAllowlist &&
          journey.trusted_contact_ids!.map(String).includes(String(user.id));
        const isAcceptedGuardian =
          !isOwner &&
          !isStaff &&
          (hasExplicitAllowlist
            ? isListedGuardian
            : await SosRepository.isUserGuardian(journey.user_id, user.id));

        if (!isOwner && !isStaff && !isAcceptedGuardian) {
          socket.emit("error", {
            message: "Forbidden: Not authorized to join this journey channel",
          });
          return;
        }

        const room = `journey:${journeyIdNum}`;
        socket.join(room);
        console.log(
          `[Socket.IO] Client ${socket.id} (${user.email}) joined room ${room}`,
        );
      } catch {
        socket.emit("error", { message: "Failed to join journey room" });
      }
    });

    socket.on("journey:leave", (data: { journeyId: string | number }) => {
      const journeyIdNum = parsePositiveInt(data?.journeyId);
      if (!journeyIdNum) return;
      socket.leave(`journey:${journeyIdNum}`);
    });

    // Client streams location update to everyone in the journey room (Owner only)
    socket.on(
      "journey:update-location",
      async (data: {
        journeyId: string | number;
        latitude: number;
        longitude: number;
        speed?: number;
        heading?: number;
      }) => {
        const journeyIdNum = parsePositiveInt(data?.journeyId);
        if (!journeyIdNum) return;

        if (
          typeof data.latitude !== "number" ||
          typeof data.longitude !== "number" ||
          !Number.isFinite(data.latitude) ||
          !Number.isFinite(data.longitude) ||
          data.latitude < -90 ||
          data.latitude > 90 ||
          data.longitude < -180 ||
          data.longitude > 180
        ) {
          socket.emit("error", { message: "Invalid location coordinates" });
          return;
        }

        try {
          const journey = await JourneyRepository.findById(journeyIdNum);
          if (!journey || String(journey.user_id) !== String(user.id)) {
            socket.emit("error", {
              message:
                "Forbidden: Cannot broadcast location for unowned journey",
            });
            return;
          }

          if (journey.status !== "active" && journey.status !== "deviated") {
            socket.emit("error", {
              message: "Journey is no longer active",
            });
            return;
          }

          const sanitizedPayload = {
            journeyId: journeyIdNum,
            userId: user.id,
            latitude: data.latitude,
            longitude: data.longitude,
            speed:
              typeof data.speed === "number" && Number.isFinite(data.speed)
                ? data.speed
                : undefined,
            heading:
              typeof data.heading === "number" && Number.isFinite(data.heading)
                ? data.heading
                : undefined,
            timestamp: new Date().toISOString(),
          };

          io.to(`journey:${journeyIdNum}`).emit(
            "journey:location",
            sanitizedPayload,
          );
        } catch {
          socket.emit("error", {
            message: "Failed to broadcast journey location",
          });
        }
      },
    );

    // Join a scoped room for an active SOS alert (Owner, Staff, or verified Guardian only)
    socket.on("sos:join", async (data: { alertId: string | number }) => {
      const alertIdNum = parsePositiveInt(data?.alertId);
      if (!alertIdNum) return;

      try {
        const alert = await SosRepository.findById(alertIdNum);
        if (!alert) {
          socket.emit("error", { message: "SOS alert not found" });
          return;
        }

        const isOwner = String(alert.user_id) === String(user.id);
        const isStaff = user.role === "admin" || user.role === "moderator";
        const isGuardian =
          !isOwner &&
          !isStaff &&
          !alert.is_test &&
          (await SosRepository.isUserGuardian(alert.user_id, user.id));

        if (!isOwner && !isStaff && !isGuardian) {
          socket.emit("error", {
            message: "Forbidden: Not authorized to join this SOS channel",
          });
          return;
        }

        const room = `sos:alert:${alertIdNum}`;
        socket.join(room);
        console.log(
          `[Socket.IO] Client ${socket.id} (${user.email}) joined SOS room ${room}`,
        );
      } catch {
        socket.emit("error", { message: "Failed to join SOS room" });
      }
    });

    socket.on("sos:leave", (data: { alertId: string | number }) => {
      const alertIdNum = parsePositiveInt(data?.alertId);
      if (!alertIdNum) return;
      socket.leave(`sos:alert:${alertIdNum}`);
    });

    // Per-socket sliding window rate limiter for audio chunks (max 60 per minute)
    const audioWindowMs = 60 * 1000;
    const maxAudioChunksPerWindow = 60;
    let audioChunkCount = 0;
    let audioWindowResetAt = Date.now() + audioWindowMs;

    // Mobile client streams 5s audio chunk (Pipe 1)
    socket.on(
      "sos:audio_chunk",
      async (data: {
        alertId: string | number;
        seq: number;
        totalChunksExpected?: number;
        durationSec?: number;
        mimeType?: string;
        data: string;
        isLast: boolean;
        sampleRate?: number;
      }) => {
        const alertIdNum = parsePositiveInt(data?.alertId);
        if (
          !alertIdNum ||
          typeof data?.data !== "string" ||
          data.data.length === 0 ||
          data.data.length > 9_500_000 ||
          (data.mimeType !== undefined &&
            (typeof data.mimeType !== "string" ||
              data.mimeType.length > 100)) ||
          typeof data.seq !== "number" ||
          !Number.isInteger(data.seq) ||
          data.seq < 0 ||
          data.seq > 1000
        ) {
          return;
        }

        if (
          data.sampleRate !== undefined &&
          (typeof data.sampleRate !== "number" ||
            !Number.isInteger(data.sampleRate) ||
            data.sampleRate < 8000 ||
            data.sampleRate > 48000)
        ) {
          socket.emit("error", {
            message: "Invalid sampleRate (must be 8000-48000)",
          });
          return;
        }

        const now = Date.now();
        if (now > audioWindowResetAt) {
          audioChunkCount = 0;
          audioWindowResetAt = now + audioWindowMs;
        }
        audioChunkCount++;
        if (audioChunkCount > maxAudioChunksPerWindow) {
          socket.emit("error", {
            message: "Too many audio chunks transmitted in a short period.",
          });
          return;
        }

        try {
          await processSosAudioChunk({
            alertId: alertIdNum,
            seq: data.seq,
            totalChunksExpected:
              typeof data.totalChunksExpected === "number" &&
              Number.isInteger(data.totalChunksExpected)
                ? data.totalChunksExpected
                : undefined,
            durationSec:
              typeof data.durationSec === "number" &&
              Number.isFinite(data.durationSec)
                ? data.durationSec
                : undefined,
            mimeType:
              typeof data.mimeType === "string" ? data.mimeType : undefined,
            data: data.data,
            isLast: Boolean(data.isLast),
            sampleRate: data.sampleRate,
            userId: user.id,
            userRole: user.role,
          });

          // Acknowledge back to emitting mobile client
          socket.emit("sos:audio_chunk_ack", {
            alertId: alertIdNum,
            seq: data.seq,
            receivedAt: new Date().toISOString(),
          });
        } catch (err: any) {
          console.error(`[Socket.IO] Error processing sos:audio_chunk:`, err);
          socket.emit("error", {
            message: err?.message || "Failed to process audio chunk",
          });
        }
      },
    );

    socket.on("disconnect", () => {
      console.log(
        `[Socket.IO] Client disconnected: ${socket.id} (${user?.email})`,
      );
    });
  });
}
