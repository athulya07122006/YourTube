import express from "express";
import { login, updateprofile, getuserbyid } from "../controllers/auth.js";
import { verifyAuth, optionalAuth } from "../middleware/auth.js";
import { getTheme, updateTheme } from "../controllers/theme.js";
import {
  checkLoginSecurity,
  sendOtp,
  verifyOtp,
  getUserDevices,
  revokeDevice,
  getLoginHistory,
} from "../controllers/security.js";

const routes = express.Router();

// Existing Auth routes
routes.post("/login", optionalAuth, login);
routes.get("/theme", verifyAuth, getTheme);
routes.patch("/theme", verifyAuth, updateTheme);

// Login Security & OTP routes
routes.post("/login-security/check", verifyAuth, checkLoginSecurity);
routes.post("/otp/send", optionalAuth, sendOtp);
routes.post("/otp/verify", optionalAuth, verifyOtp);

// Trusted Devices & Login History
routes.get("/devices", verifyAuth, getUserDevices);
routes.delete("/devices/:id", verifyAuth, revokeDevice);
routes.get("/login-history", verifyAuth, getLoginHistory);

routes.get("/:id", getuserbyid);
routes.patch("/update/:id", verifyAuth, updateprofile);

export default routes;
