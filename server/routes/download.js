import express from "express";
import rateLimit from "express-rate-limit";
import {
  getDownloadStatus,
  requestDownloadToken,
  streamDownloadFile,
  getMyDownloads,
  updateUserPlanDev,
} from "../controllers/download.js";
import { verifyAuth } from "../middleware/auth.js";

const routes = express.Router();

// Rate limiters to prevent automated brute-force / abuse
const downloadApiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 100, // 100 requests per 15 minutes per IP
  message: { message: "Too many download requests. Please try again later." },
  standardHeaders: true,
  legacyHeaders: false,
});

const downloadFileLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60, // 60 file streams per 15 minutes per IP
  message: { message: "Too many file streaming requests. Please try again later." },
  standardHeaders: true,
  legacyHeaders: false,
});

// Download endpoints
routes.get("/status", verifyAuth, getDownloadStatus);
routes.get("/my", verifyAuth, getMyDownloads);
routes.post("/:videoId", verifyAuth, downloadApiLimiter, requestDownloadToken);
routes.get("/file/:token", downloadFileLimiter, streamDownloadFile);
routes.patch("/plan", verifyAuth, updateUserPlanDev);

export default routes;
