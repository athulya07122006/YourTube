import "./config/env.js";
import { validateProductionEnv } from "./config/env.js";
import dns from "node:dns";
import http from "node:http";

dns.setServers(["8.8.8.8", "1.1.1.1"]);

// Fail safely in production if critical secrets are missing
validateProductionEnv();

import express from "express";
import cors from "cors";
import path from "path";
import mongoose from "mongoose";
import rateLimit from "express-rate-limit";
import connectDB, { isDatabaseInitialized } from "./config/db.js";
import Video from "./Modals/video.js";
import userroutes from "./routes/auth.js";
import videoroutes from "./routes/video.js";
import likeroutes from "./routes/like.js";
import watchlaterroutes from "./routes/watchlater.js";
import historyrroutes from "./routes/history.js";
import commentroutes from "./routes/comment.js";
import downloadroutes from "./routes/download.js";
import paymentroutes from "./routes/payment.js";
import subscriptionroutes from "./routes/subscription.js";
import watchpartyroutes from "./routes/watchParty.js";
import advertisementroutes from "./routes/advertisement.js";
import { getPlans, handleRazorpayWebhook } from "./controllers/payment.js";
import { checkStartupServicesConfig } from "./config/razorpay.js";
import { initSocketServer, getIO } from "./services/socketService.js";
import { streamVideo, isR2Configured } from "./services/storageService.js";

const app = express();

// Trust the first reverse-proxy hop (Render / Vercel / CDN) for accurate req.ip and rate-limiting
app.set("trust proxy", 1);

// Configurable CORS allowlist
const configuredOrigins = (
  process.env.CORS_ALLOWED_ORIGINS ||
  process.env.CLIENT_URL ||
  process.env.FRONTEND_URL ||
  ""
)
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);

export const isAllowedOrigin = (origin) => {
  if (!origin) return true; // Server-to-server, curl, mobile native
  if (configuredOrigins.includes(origin)) return true;
  if (
    origin === "http://localhost:3000" ||
    origin === "http://localhost:3001" ||
    origin === "http://127.0.0.1:3000" ||
    origin === "http://127.0.0.1:3001"
  ) {
    return true;
  }
  // Allow LAN private IP addresses in development or local networks
  if (
    /^https?:\/\/(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)(:\d+)?$/.test(
      origin
    )
  ) {
    return true;
  }
  return false;
};

// Security Headers Middleware
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("X-XSS-Protection", "1; mode=block");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  next();
});

// Native Cookie Parser (guarantees req.cookies is always an object, no undefined crashes)
app.use((req, res, next) => {
  req.cookies = {};
  const cookieHeader = req.headers.cookie;
  if (cookieHeader) {
    cookieHeader.split(";").forEach((cookie) => {
      const parts = cookie.split("=");
      if (parts.length >= 2) {
        const name = parts[0].trim();
        const value = parts.slice(1).join("=").trim();
        try {
          req.cookies[name] = decodeURIComponent(value);
        } catch {
          req.cookies[name] = value;
        }
      }
    });
  }
  next();
});

// Middleware
app.use(
  cors({
    origin: (origin, callback) => {
      if (isAllowedOrigin(origin)) {
        callback(null, true);
      } else {
        if (process.env.NODE_ENV === "production") {
          callback(new Error(`CORS blocked for origin: ${origin}`));
        } else {
          callback(null, true); // Dev fallback
        }
      }
    },
    credentials: true,
    methods: ["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
    allowedHeaders: [
      "Content-Type",
      "Authorization",
      "X-Razorpay-Signature",
      "x-device-id",
      ...(process.env.NODE_ENV === "test"
        ? ["x-test-city", "x-test-state", "x-test-country", "x-test-ip"]
        : []),
    ],
  })
);

// General Rate Limiter for Authentication & Security endpoints
export const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  message: { message: "Too many authentication attempts. Please try again after 15 minutes." },
  standardHeaders: true,
  legacyHeaders: false,
});

// CRITICAL: Mount Razorpay Webhook with raw body BEFORE global express.json()
app.post(
  "/payment/webhook",
  express.raw({ type: "*/*" }),
  handleRazorpayWebhook
);

app.use(express.json({ limit: "30mb" }));
app.use(express.urlencoded({ limit: "30mb", extended: true }));

// Serve video and static uploads with range-request support and CORS
// Protects direct browser document navigation to prevent quota bypass
const uploadsPath = path.resolve(process.env.UPLOAD_DIR || "uploads");
app.use(
  "/uploads",
  (req, res, next) => {
    // If a browser tries to navigate directly to download a video file without playback intent
    if (req.headers["sec-fetch-dest"] === "document") {
      return res.status(403).json({
        message: "Direct file download is prohibited. Please use the authorized video player or download button.",
      });
    }
    next();
  },
  async (req, res, next) => {
    let decodedPath;
    try {
      decodedPath = decodeURIComponent(req.path || "");
    } catch {
      return res.status(400).json({ message: "Invalid upload path encoding." });
    }

    if (decodedPath.includes("\0")) {
      return res.status(400).json({ message: "Invalid upload path." });
    }

    const normalizedRel = decodedPath.replace(/\\/g, "/").replace(/^\/+/, "").trim();
    if (!normalizedRel) {
      return next();
    }
    if (normalizedRel.split("/").includes("..")) {
      return res.status(400).json({ message: "Invalid upload path." });
    }

    const filename = path.posix.basename(normalizedRel);
    if (!filename || filename === "." || filename === "..") {
      return next();
    }

    // Fail closed with 503 if DB was initialized (or outside test fixtures) and is unavailable
    if (mongoose.connection.readyState !== 1) {
      if (isDatabaseInitialized() || process.env.NODE_ENV !== "test") {
        return res.status(503).json({
          message: "Database temporarily unavailable. Please try again shortly.",
        });
      }
      // Allow pure DB-less unit test fixtures to serve static test assets
      return next();
    }

    try {
      const winRel = normalizedRel.replace(/\//g, "\\");
      const matchClauses = [
        { filename },
        { filepath: `uploads/${filename}` },
        { filepath: `uploads\\${filename}` },
        { filepath: `videos/${filename}` },
        { filepath: `r2://videos/${filename}` },
        { filepath: `r2://uploads/${filename}` },
        { storageKey: `uploads/${filename}` },
        { storageKey: `uploads\\${filename}` },
        { storageKey: `videos/${filename}` },
        { storageKey: `r2://videos/${filename}` },
      ];

      if (normalizedRel !== filename) {
        matchClauses.push(
          { filepath: `uploads/${normalizedRel}` },
          { filepath: `uploads\\${winRel}` },
          { filepath: `videos/${normalizedRel}` },
          { filepath: `r2://videos/${normalizedRel}` },
          { storageKey: `uploads/${normalizedRel}` },
          { storageKey: `uploads\\${winRel}` },
          { storageKey: `videos/${normalizedRel}` }
        );
      }

      // Shared-storage precedence: if ANY active sibling video still references this file/key, allow streaming
      const activeExists = await Video.exists({
        status: { $ne: "deleting" },
        $or: matchClauses,
      });
      if (activeExists) {
        return next();
      }

      const deletingExists = await Video.exists({
        status: "deleting",
        $or: matchClauses,
      });
      if (deletingExists) {
        return res.status(404).json({ message: "Video not found." });
      }

      return next();
    } catch (err) {
      console.error("[UploadsGuard] Error checking video deletion status:", err?.message || err);
      return res.status(503).json({
        message: "Unable to verify media availability right now. Please try again.",
      });
    }
  },
  express.static(uploadsPath, {
    setHeaders: (res) => {
      res.setHeader("Accept-Ranges", "bytes");
      res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
      res.setHeader("Access-Control-Allow-Origin", "*");
    },
  }),
  // Cloudflare R2 streaming fallback when file is not on local disk
  async (req, res, next) => {
    if (isR2Configured()) {
      const filename = path.basename(req.path);
      const key = `videos/${filename}`;
      try {
        return await streamVideo(req, res, {
          storageType: "r2",
          storageKey: key,
          filepath: `r2://${key}`,
          filename,
        });
      } catch (err) {
        return next();
      }
    }
    next();
  }
);

// Health check and root route
app.get("/", (req, res) => {
  res.json({
    status: "ok",
    message: "YourTube backend API is running",
    timestamp: new Date().toISOString(),
  });
});

app.get("/health", (req, res) => {
  res.json({
    status: "healthy",
    database: "connected",
    uptime: process.uptime(),
  });
});

// Plans catalog (Public)
app.get("/plans", getPlans);

// API Routes
app.use("/user", userroutes);
app.use("/auth", userroutes);
app.use("/video", videoroutes);
app.use("/like", likeroutes);
app.use("/watch", watchlaterroutes);
app.use("/history", historyrroutes);
app.use("/comment", commentroutes);
app.use("/download", downloadroutes);
app.use("/payment", paymentroutes);
app.use("/subscription", subscriptionroutes);
app.use("/watch-party", watchpartyroutes);
app.use("/ads", advertisementroutes);

// Global Error Handler
app.use((err, req, res, next) => {
  console.error("Unhandled Server Error:", err);
  if (err.name === "MulterError") {
    return res.status(400).json({ message: `Upload error: ${err.message}` });
  }
  return res.status(err.status || 500).json({
    message: err.message || "Internal server error occurred.",
  });
});

const PORT = process.env.PORT || 5000;

// Connect to MongoDB Atlas BEFORE listening
const startServer = async () => {
  try {
    await connectDB();
    await checkStartupServicesConfig();
    const httpServer = http.createServer(app);
    const io = initSocketServer(httpServer);
    httpServer.listen(PORT, "0.0.0.0", () => {
      console.log(`Server running on port ${PORT} on 0.0.0.0 (LAN and local access enabled)`);
    });
    return { server: httpServer, io, app };
  } catch (error) {
    console.error("Fatal Error: Could not connect to database. Server failed to start.", error.message);
    if (process.env.NODE_ENV !== "test") {
      process.exit(1);
    }
  }
};

// Start server only when run directly as main entrypoint
const isMain = process.argv[1] && (
  process.argv[1].endsWith("index.js") ||
  process.argv[1].includes("nodemon")
);

if (isMain && process.env.NODE_ENV !== "test") {
  startServer();
}

export { app, startServer, getIO };
export default app;
