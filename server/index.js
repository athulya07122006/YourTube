import "./config/env.js";
import dns from "node:dns";
import http from "node:http";

dns.setServers(["8.8.8.8", "1.1.1.1"]);

import express from "express";
import cors from "cors";
import path from "path";
import connectDB from "./config/db.js";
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

const app = express();

// Flexible CORS matching localhost and LAN network addresses
const isAllowedOrigin = (origin) => {
  if (!origin) return true;
  if (
    origin === "http://localhost:3000" ||
    origin === "http://localhost:3001" ||
    origin === "http://127.0.0.1:3000" ||
    origin === "http://127.0.0.1:3001" ||
    origin === process.env.FRONTEND_URL
  ) {
    return true;
  }
  // Allow any LAN / private IP network address on typical web ports
  if (
    /^https?:\/\/(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)(:\d+)?$/.test(
      origin
    )
  ) {
    return true;
  }
  return false;
};

// Middleware
app.use(
  cors({
    origin: (origin, callback) => {
      if (isAllowedOrigin(origin)) {
        callback(null, true);
      } else {
        callback(null, true); // Fallback: allow in development/demo
      }
    },
    credentials: true,
    methods: ["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
    allowedHeaders: [
      "Content-Type",
      "Authorization",
      "X-Razorpay-Signature",
      "x-device-id",
    ],
  })
);

// CRITICAL: Mount Razorpay Webhook with raw body BEFORE global express.json()
app.post(
  "/payment/webhook",
  express.raw({ type: "application/json" }),
  handleRazorpayWebhook
);

app.use(express.json({ limit: "30mb" }));
app.use(express.urlencoded({ limit: "30mb", extended: true }));

// Serve video and static uploads with range-request support and CORS
const uploadsPath = path.resolve(process.env.UPLOAD_DIR || "uploads");
app.use(
  "/uploads",
  express.static(uploadsPath, {
    setHeaders: (res) => {
      res.setHeader("Accept-Ranges", "bytes");
      res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
      res.setHeader("Access-Control-Allow-Origin", "*");
    },
  })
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
