import express from "express";
import rateLimit from "express-rate-limit";
import { login, updateprofile, getuserbyid } from "../controllers/auth.js";
import { verifyAuth, optionalAuth } from "../middleware/auth.js";
import { getTheme, updateTheme } from "../controllers/theme.js";
import {
  checkLoginSecurity,
  getVerificationStatus,
  sendOtp,
  verifyOtp,
  getUserDevices,
  revokeDevice,
  getLoginHistory,
} from "../controllers/security.js";

const routes = express.Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100,
  message: { message: "Too many authentication requests. Please try again after 15 minutes." },
  standardHeaders: true,
  legacyHeaders: false,
});

const otpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  message: { message: "Too many incorrect attempts. Please try again later." },
  standardHeaders: true,
  legacyHeaders: false,
});

// Existing Auth routes
routes.post("/login", authLimiter, optionalAuth, login);
routes.get("/theme", verifyAuth, getTheme);
routes.patch("/theme", verifyAuth, updateTheme);

// Login Security & OTP routes
routes.post("/login-security/check", authLimiter, verifyAuth, checkLoginSecurity);
routes.get("/verification-status", verifyAuth, getVerificationStatus);
routes.post("/otp/send", otpLimiter, optionalAuth, sendOtp);
routes.post("/otp/verify", otpLimiter, optionalAuth, verifyOtp);

// Trusted Devices & Login History
routes.get("/devices", verifyAuth, getUserDevices);
routes.delete("/devices/:id", verifyAuth, revokeDevice);
routes.get("/login-history", verifyAuth, getLoginHistory);

routes.get("/:id", optionalAuth, getuserbyid);
routes.patch("/update/:id", verifyAuth, updateprofile);

export default routes;
