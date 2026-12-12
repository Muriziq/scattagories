import express from "express";
import http from "http";
import { Server, Socket } from "socket.io";
import cors from "cors";
import dotenv from "dotenv";
import register from "./router/register";
import refresh from "./router/refresh";
import rateLimit from "express-rate-limit";
import cookieParser from "cookie-parser";
import games from "./router/games";
import pool from "./db";
import { getRoom, publicRooms, privateRooms, getTotalRoomsCount } from "./model/gamesModel";
import { verifyAccessToken, UserPayload } from "./utils/jwt";
import {
  initCategoryManager,
  getCategoryStats,
  triggerBackgroundSync,
} from "./services/categoryManager";
import { initAccountCleanup } from "./services/accountCleanup";

import path from "path";
import crypto from "crypto";
import { rateLimitKeyGenerator } from "./utils/rateLimitKey";

dotenv.config();

const app = express();
app.disable("x-powered-by");

// Trust Render's reverse proxy so express-rate-limit correctly identifies client IPs
app.set("trust proxy", 1);

const server = http.createServer(app);

const PORT = process.env.PORT || 5000;


// Allowed origins for CORS in development and production
const allowedOrigins = Array.from(
  new Set([
    process.env.CLIENT_URL || "http://localhost:3000",
    "http://localhost:3000",
    "http://127.0.0.1:3000",
  ])
);

// Flexible origin checker supporting exact matches and Vercel preview domains
function isAllowedOrigin(origin?: string): boolean {
  if (!origin) return true; // Allow mobile apps, curl, or server-to-server calls
  const cleanOrigin = origin.replace(/\/+$/, "");
  if (allowedOrigins.includes(cleanOrigin)) return true;
  return false;
}

const corsOptions: cors.CorsOptions = {
  origin: (origin, callback) => {
    if (isAllowedOrigin(origin)) {
      callback(null, true);
    } else {
      callback(new Error(`Not allowed by CORS: ${origin}`));
    }
  },
  credentials: true,
};

// General API rate limiter (300 requests per 15 minutes for smooth UI navigation and search)
export const generalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: rateLimitKeyGenerator,
  message: {
    message: "Too many requests from this IP, please try again after 15 minutes.",
  },
});

// Cookie parser must run before generalLimiter so keyGenerator can read auth cookies
app.use(cors(corsOptions));
app.use(cookieParser());
app.use(generalLimiter);
app.use(express.json({ limit: "50kb" }));
app.use(express.urlencoded({ extended: true, limit: "50kb" }));
app.use("/user", register);
app.use("/games", games);
app.use("/refresh", refresh);

// 1. Public lightweight liveness probe (for uptime monitors & load balancers, zero DB load)
app.get("/health", (req, res) => {
  return res.status(200).json({
    status: "healthy",
    timestamp: new Date().toISOString(),
  });
});

function isValidMonitoringKey(req: express.Request): boolean {
  const configuredKey = process.env.MONITORING_KEY;
  const providedKey = req.headers["x-monitoring-key"];
  if (!configuredKey || typeof providedKey !== "string") return false;
  const a = Buffer.from(providedKey);
  const b = Buffer.from(configuredKey);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

// 2. Protected diagnostics endpoint for admin & internal telemetry
app.get("/health/detailed", async (req, res) => {
  if (!isValidMonitoringKey(req)) {
    return res.status(403).json({ message: "Forbidden: Invalid credentials" });
  }

  const startTime = Date.now();
  try {
    // Probe PostgreSQL connection and measure query response latency
    await pool.query("SELECT 1 AS healthy;");
    const dbLatencyMs = Date.now() - startTime;

    return res.status(200).json({
      status: "healthy",
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.floor(process.uptime()),
      database: {
        status: "connected",
        latencyMs: dbLatencyMs,
        pool: {
          totalClients: pool.totalCount,
          idleClients: pool.idleCount,
          waitingRequests: pool.waitingCount,
        },
      },
      activeRoomsCount: getTotalRoomsCount(),
      categories: getCategoryStats(),
      memory: {
        rssMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
        heapUsedMb: Math.round(process.memoryUsage().heapUsed / 1024 / 1024),
      },
    });
  } catch (error: any) {
    const dbLatencyMs = Date.now() - startTime;
    console.error("Health check failure:", error);
    return res.status(503).json({
      status: "degraded",
      timestamp: new Date().toISOString(),
      database: {
        status: "disconnected",
        latencyMs: dbLatencyMs,
        error: error.message,
      },
      categories: getCategoryStats(),
      activeRoomsCount: getTotalRoomsCount(),
    });
  }
});

// 3. Protected endpoint to trigger on-demand category sync without waiting for 30-day interval
app.post("/health/sync-categories", (req, res) => {
  if (!isValidMonitoringKey(req)) {
    return res.status(403).json({ message: "Forbidden: Invalid credentials" });
  }

  const result = triggerBackgroundSync();
  return res.status(result.started ? 200 : 409).json(result);
});

// Root welcome route
app.get("/", (req, res) => {
  res.json({ message: "Scatterblitz API is running. Check /health for database and system metrics." });
});

// Global Express error handler
app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
  console.error("Unhandled express error:", err);
  res.status(500).json({ message: "Internal Server Error" });
});

// Socket.IO Server Setup with 10KB maximum packet payload limit
export const io = new Server(server, {
  maxHttpBufferSize: 1e4, // 10 KB limit per socket packet to prevent memory exhaustion / payload flooding
  cors: {
    origin: (origin, callback) => {
      if (isAllowedOrigin(origin)) {
        callback(null, true);
      } else {
        callback(new Error(`Not allowed by CORS: ${origin}`));
      }
    },
    methods: ["GET", "POST"],
    credentials: true,
  },
});

export interface AuthenticatedSocket extends Socket {
  user?: UserPayload;
}

// Socket authentication middleware: verifies JWT handshake token before establishing connection
io.use((socket: AuthenticatedSocket, next) => {
  const token = socket.handshake.auth?.token;
  if (!token) {
    return next(new Error("Authentication error"));
  }

  try {
    const decoded = verifyAccessToken<UserPayload>(token);
    socket.user = decoded;
    next();
  } catch (err) {
    next(new Error("Authentication error"));
  }
});

// Per-user/socket event rate tracker (mitigates socket event flood attacks: max 30 events/sec)
// Keyed by user ID when authenticated so page refreshes do not reset the rate limit.
const socketEventTracker = new Map<
  string,
  { count: number; resetTime: number; disconnectedAt?: number }
>();

// Periodically purge stale/disconnected socket rate-limit entries every 60s
setInterval(() => {
  const now = Date.now();
  for (const [key, tracker] of socketEventTracker.entries()) {
    if (
      now > tracker.resetTime &&
      (!tracker.disconnectedAt || now - tracker.disconnectedAt > 60_000)
    ) {
      socketEventTracker.delete(key);
    }
  }
}, 60_000);

// Socket.IO Connection and Game Event Handlers
io.on("connection", (socket: AuthenticatedSocket) => {
  console.log(`Socket connected: ${socket.id}`);
  const trackerKey = socket.user?.id || socket.id;
  const existingTracker = socketEventTracker.get(trackerKey);
  if (existingTracker) {
    existingTracker.disconnectedAt = undefined;
  }

  // Socket flood protection middleware: throttles rapid packet flooding
  socket.use(([event], next) => {
    const now = Date.now();
    let tracker = socketEventTracker.get(trackerKey);

    if (!tracker || now > tracker.resetTime) {
      tracker = { count: 1, resetTime: now + 1000 };
      socketEventTracker.set(trackerKey, tracker);
      return next();
    }

    tracker.count++;
    if (tracker.count > 30) {
      console.warn(`[Socket Throttled] Socket ${socket.id} (${trackerKey}) exceeded event rate limit on '${event}'`);
      return socket.emit("error", { message: "Too many socket requests. Please slow down.", type: "rate-limit" });
    }

    next();
  });

  // Handles joining or re-joining a room lobby
  socket.on("room:join", (data: { roomId: string; password?: string }) => {
    const rawRoomId = data?.roomId;
    const password = data?.password || "";

    if (!socket.user) {
      return socket.emit("error", { message: "Unauthorized: Authentication required", type: "authorization" });
    }
    const username = socket.user.username;
    const requestedRoomId = rawRoomId ? rawRoomId.toUpperCase() : null;

    // Check if player is already occupying an active, un-ended room
    for (const room of [...publicRooms.values(), ...privateRooms.values()]) {
      if (requestedRoomId && room.id === requestedRoomId) continue;
      if (room.status === "ended") continue;
      const p = room.participants.get(username);
      if (p && !p.hasLeft) {
        return socket.emit("error", { message: "You are already in a room.", type: "change-room", roomID: room.id });
      }
    }

    if (!rawRoomId) {
      return socket.emit("error", { message: "Room ID is required", type: "authorization" });
    }

    const roomId = rawRoomId.toUpperCase();

    const room = getRoom(roomId);
    if (!room) {
      return socket.emit("error", { message: "Room not found or has expired.", type: "room" });
    }
    if (room.status === "ended") {
      return socket.emit("error", { message: "This game has already ended.", type: "room" });
    }
    if (!room.isPublic && room.password !== password) {
      return socket.emit("error", { message: "Incorrect Password", type: "password" });
    }

    let participant = room.participants.get(username);
    if (!participant) {
      // Reject new participants if game has already started or room is full
      if (room.status !== "waiting") {
        return socket.emit("error", { message: "Game is already in progress.", type: "room" });
      }
      if (room.participants.size >= room.maxPlayers) {
        return socket.emit("error", { message: "Room is currently full.", type: "room" });
      }
      room.addParticipant(socket);
      socket.join(roomId);
    } else {
      // Reconnecting player: join room channel FIRST so reconnect broadcasts are received
      socket.join(roomId);
      room.handlePlayerReconnect(username, socket, io);
      if (room.status !== "waiting") {
        socket.emit("game:started", "Game Has Started");
      }
    }

    // Clear unjoined room timeout once host socket connects
    if (socket.user.username === room.hostUsername) {
      room.clearConnectionTimeout();
    }

    io.to(roomId).emit("room:participants", room.getRoomParticipantsData());
  });

  // Host starts the game from the waiting room lobby
  socket.on("game:start", (rawRoomId: string) => {
    if (!socket.user) {
      return socket.emit("error", { message: "Unauthorized: Authentication required", type: "authorization" });
    }
    const roomId = rawRoomId?.toUpperCase();
    const room = getRoom(roomId);
    if (!room) {
      return socket.emit("error", { message: "Room not found or has expired.", type: "room" });
    }
    if (room.hostUsername !== socket.user.username) {
      return socket.emit("error", { message: "You are not the host of this room", type: "room" });
    }
    if (room.status !== "waiting") {
      return socket.emit("error", { message: "Game is already in progress.", type: "room" });
    }

    room.status = "letter_selection";
    room.getNextUserTurn(io, socket);
    return io.to(roomId).emit("game:started", "Game Has Started");
  });

  // Syncs room state for a player entering the live game screen
  socket.on("game:join", ({ roomId: rawRoomId, clientSendTime }: { roomId: string; clientSendTime?: number }) => {
    if (!socket.user) {
      return socket.emit("error", { message: "Unauthorized: Authentication required", type: "authorization" });
    }

    const roomId = rawRoomId?.toUpperCase();
    const room = getRoom(roomId);
    if (!room) {
      return socket.emit("error", { message: "Room not found or has expired.", type: "room" });
    }
    if (room.status === "waiting") {
      return socket.emit("error", { message: "Game is not started yet.", type: "not-started" });
    }
    if (room.status === "ended") {
      return socket.emit("error", { message: "Game has ended", type: "room" });
    }
    const participant = room.participants.get(socket.user.username);
    if (!participant) {
      return socket.emit("error", { message: "You are not a participant in this room.", type: "room" });
    }

    socket.join(roomId);

    // Reconnecting player in active game: restore connection state and cancel pending forfeit/disconnect timers
    room.handlePlayerReconnect(socket.user.username, socket, io);

    // Clear unjoined room timeout once host socket connects
    if (socket.user.username === room.hostUsername) {
      room.clearConnectionTimeout();
    }

    socket.emit("room:state", {
      serverTime: Date.now(),
      clientSendTime,
      participants: room.getParticipantsList(),
      allLetters: room.getAllLetters(),
      availableLetters: room.availableLetters,
      categories: room.categories,
      currentRound: room.currentRound,
      totalRound: room.totalRound,
      usersTurn: room.usersTurn,
      activeLetter: room.activeLetter,
      status: room.status,
      submitStatus: room.submitStatus,
      hasSubmitted: Boolean(
        room.activeLetter &&
          room.detailedSubmissions[room.activeLetter]?.[socket.user.username]
      ),
      isForfeitPaused: room.forfeitTimer !== null,
      maxTimePerRound: room.maxTimePerRound,
      selectionTimeLimit: room.selectionTimeLimit,
      selectionStartTime: room.selectionStartTime,
      roundStartTime: room.roundStartTime,
      hostUsername: room.hostUsername,
      maxPlayers: room.maxPlayers,
    });
  });

  // Handles active player picking a letter during letter_selection phase
  socket.on("letter:select", ({ roomID, letter }: { roomID: string; letter: string }) => {
    if (!socket.user) {
      return socket.emit("error", "Unauthorized: Authentication required");
    }
    const roomId = roomID?.toUpperCase();
    const room = getRoom(roomId);
    if (room?.forfeitTimer !== null) {
      return socket.emit("error", "Game is currently paused waiting for opponent reconnection.");
    }
    const participant = room?.participants.get(socket.user.username);
    if (
      !participant ||
      socket.user.username !== room?.usersTurn ||
      room.status !== "letter_selection"
    ) {
      return socket.emit("error", "Not Your Turn.");
    }
    room.setActiveLetter(letter, io, socket);
  });

  // Active player stops the round early during sprint
  socket.on("round:stop", (roomID: string) => {
    if (!socket.user) {
      return socket.emit("error", "Unauthorized: Authentication required");
    }

    const roomId = roomID?.toUpperCase();
    const room = getRoom(roomId);
    if (room?.forfeitTimer !== null) {
      return socket.emit("error", "Game is currently paused waiting for opponent reconnection.");
    }
    const participant = room?.participants.get(socket.user.username);

    const isTurnPlayer = socket.user.username === room?.usersTurn;
    const isComputerTurn = room?.usersTurn === "computer";

    if (
      !participant ||
      room?.status !== "active_sprint" ||
      (!isTurnPlayer && !isComputerTurn)
    ) {
      return socket.emit("error", "Not Your Turn.");
    }

    room.startRecapTimer(io, socket);
    io.to(roomId).emit("round:ended", { reason: "stopped_by_player" });
  });

  // Submits category answers for the active round
  socket.on(
    "answer:submit",
    ({
      roomID,
      answers,
      telemetry,
    }: {
      roomID: string;
      answers: Record<string, string>;
      telemetry?: {
        pasteAttempts?: number;
        blurCount?: number;
      };
    }) => {
      if (!socket.user) {
        return socket.emit("error", "Unauthorized: Authentication required");
      }
      const roomId = roomID?.toUpperCase();
      const room = getRoom(roomId);
      if (room?.forfeitTimer !== null) {
        return socket.emit("error", "Game is currently paused waiting for opponent reconnection.");
      }
      const participant = room?.participants.get(socket.user.username);
      if (!participant) return socket.emit("error", "Participant not found");
      room?.saveAnswers(socket.user.username, answers, socket, io, telemetry);
    }
  );

  // Real-time category input focus / blur events for server-side anti-cheat verification
  socket.on("input:focus", ({ roomID, category }: { roomID: string; category: string }) => {
    if (!socket.user || !roomID || !category) return;
    const room = getRoom(roomID.toUpperCase());
    if (room?.forfeitTimer !== null) return;
    room?.recordInputFocus(socket.user.username, category);
  });

  socket.on(
    "input:blur",
    ({
      roomID,
      category,
      value,
    }: {
      roomID: string;
      category: string;
      value?: string;
    }) => {
      if (!socket.user || !roomID || !category) return;
      const room = getRoom(roomID.toUpperCase());
      if (room?.forfeitTimer !== null) return;
      room?.recordInputBlur(socket.user.username, category, value);
    }
  );

  // Skip review vote during recap phase
  socket.on("recap:skip", (roomID: string) => {
    if (!socket.user) return;
    const roomId = roomID?.toUpperCase();
    const room = getRoom(roomId);
    if (room?.forfeitTimer !== null) {
      return socket.emit("error", "Game is currently paused waiting for opponent reconnection.");
    }
    if (room && socket.user) {
      room.handleRecapSkip(socket.user.username, io, socket);
    }
  });

  // Explicitly leaves room and updates remaining participants
  socket.on("room:leave", (roomID: string) => {
    const roomId = roomID?.toUpperCase();
    const room = getRoom(roomId);
    if (!room) return socket.emit("error", "Room Not Found or Expired.");
    if (socket.user) {
      room.removeParticipant(socket.user.username, io, socket);
    }
    socket.leave(roomId);
    io.to(roomId).emit("room:participants", room.getRoomParticipantsData());
  });

  // Handles disconnect without disrupting active games or page refreshes
  socket.on("disconnect", () => {
    const tracker = socketEventTracker.get(trackerKey);
    if (tracker) {
      tracker.disconnectedAt = Date.now();
    }

    if (socket.user) {
      const username = socket.user.username;
      console.log(`Socket disconnected: ${username} (${socket.id})`);

      const allRooms = [...publicRooms.values(), ...privateRooms.values()];
      for (const room of allRooms) {
        const participant = room.participants.get(username);
        if (!participant) continue;

        // Ignore stale disconnect events from superseded sockets
        if (participant.socketId && participant.socketId !== socket.id) {
          console.log(`[Socket] Ignoring stale disconnect from old socket ${socket.id} for ${username} (current active socket: ${participant.socketId})`);
          continue;
        }

        if (room.status === "waiting") {
          // Pre-game lobby: remove immediately
          room.removeParticipant(username, io, socket);
          io.to(room.id).emit("room:participants", room.getRoomParticipantsData());
          break;
        } else if (room.status !== "ended") {
          // Active game: trigger 30s disconnect grace period without immediate removal
          room.handlePlayerDisconnect(username, io);
          break;
        }
      }
    }
  });
});

// Global error handling guards to prevent unhandled rejections/exceptions from crashing the server
process.on("unhandledRejection", (reason: any) => {
  console.error("[Process] Unhandled Promise Rejection:", reason?.stack || reason);
});

process.on("uncaughtException", (error: Error) => {
  console.error("[Process] Uncaught Exception:", error.stack || error.message);
});

// Start Server
async function startServer() {
  // 1. Initialize background category manager & verify cache freshness
  initCategoryManager();
  initAccountCleanup();

  // 2. Verify database connection before accepting traffic
  try {
    const dbClient = await pool.connect();
    console.log("Successfully connected to PostgreSQL database!");
    dbClient.release();
  } catch (err: any) {
    console.error("[Database Warning] Failed to connect to PostgreSQL:", err.message);
  }

  // 3. Start HTTP and WebSocket listener
  server.listen(PORT, () => {
    console.log(`Server is running on port ${PORT}`);
  });
}

startServer();
