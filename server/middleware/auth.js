import { getFirebaseAuth } from "../config/firebaseAdmin.js";
import User from "../Modals/Auth.js";
import OTPChallenge from "../Modals/OTPChallenge.js";
import { hashDeviceId } from "../services/securityService.js";

const isUserConfiguredAsModerator = (email) => {
  if (!email) return false;
  const modEmails = (process.env.MODERATOR_EMAILS || "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return modEmails.includes(email.toLowerCase());
};

const checkUnverifiedSessionChallenge = async (req, user) => {
  const url = req.originalUrl || req.url || "";
  // Exclude routes specifically designed for checking and completing login security / OTP
  if (url.includes("/login-security") || url.includes("/otp/")) {
    return null;
  }

  const deviceId = req.headers["x-device-id"] || req.cookies?.yourtube_device_id;
  if (deviceId && user) {
    const hashedDeviceId = hashDeviceId(deviceId);
    const activeChallenge = await OTPChallenge.findOne({
      user: user._id,
      "deviceMetadata.hashedDeviceId": hashedDeviceId,
      isUsed: false,
      expiresAt: { $gt: new Date() },
    });
    return activeChallenge;
  }
  return null;
};

/**
 * Middleware: Verify Firebase ID Token
 * Does NOT trust client-supplied user IDs or emails.
 * Derives user identity strictly from verified Firebase token.
 */
export const verifyAuth = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({ message: "Authentication required. No token provided." });
    }

    const token = authHeader.split(" ")[1];

    // Testing hook: in test environment, allow mock tokens for automated test suites
    if (process.env.NODE_ENV === "test" && token.startsWith("test-token-")) {
      const email = token.replace("test-token-", "").toLowerCase();
      let user = await User.findOne({ email });
      const isMod = isUserConfiguredAsModerator(email);

      if (!user) {
        user = await User.create({
          email,
          name: email.split("@")[0],
          channelname: email.split("@")[0],
          isModerator: isMod,
          role: isMod ? "moderator" : "user",
        });
      } else if (isMod && (!user.isModerator || user.role !== "moderator")) {
        user.isModerator = true;
        user.role = "moderator";
        await user.save();
      }
      req.user = user;
      req.firebaseUser = { uid: "test-uid-" + email, email };

      const pendingChallenge = await checkUnverifiedSessionChallenge(req, user);
      if (pendingChallenge) {
        return res.status(403).json({
          message: "Device verification required. Please complete OTP verification to access protected resources.",
          requiresOtp: true,
          challengeId: pendingChallenge.challengeId,
        });
      }

      return next();
    }

    const firebaseAuth = getFirebaseAuth();
    if (!firebaseAuth) {
      return res.status(500).json({ message: "Firebase Admin is not configured." });
    }

    let decodedToken;
    try {
      decodedToken = await firebaseAuth.verifyIdToken(token);
    } catch (tokenError) {
      console.error("Token verification failed:", tokenError.message);
      return res.status(401).json({ message: "Invalid or expired authentication token." });
    }

    const { email, uid, name, picture } = decodedToken;
    if (!email) {
      return res.status(401).json({ message: "Token does not contain an email address." });
    }

    const lowerEmail = email.toLowerCase();
    const isMod = isUserConfiguredAsModerator(lowerEmail);

    // Lookup user in MongoDB or provision if first-time sign-in
    let user = await User.findOne({
      $or: [{ firebaseUid: uid }, { email: lowerEmail }],
    });

    if (!user) {
      user = await User.create({
        email: lowerEmail,
        name: name || lowerEmail.split("@")[0],
        image: picture || "https://github.com/shadcn.png",
        firebaseUid: uid,
        isModerator: isMod,
        role: isMod ? "moderator" : "user",
      });
    } else {
      let needsSave = false;
      if (!user.firebaseUid) {
        user.firebaseUid = uid;
        needsSave = true;
      }
      if (isMod && (!user.isModerator || user.role !== "moderator")) {
        user.isModerator = true;
        user.role = "moderator";
        needsSave = true;
      }
      if (needsSave) {
        await user.save();
      }
    }

    req.user = user;
    req.firebaseUser = decodedToken;

    const pendingChallenge = await checkUnverifiedSessionChallenge(req, user);
    if (pendingChallenge) {
      return res.status(403).json({
        message: "Device verification required. Please complete OTP verification to access protected resources.",
        requiresOtp: true,
        challengeId: pendingChallenge.challengeId,
      });
    }

    next();
  } catch (error) {
    console.error("verifyAuth error:", error);
    return res.status(500).json({ message: "Authentication processing error." });
  }
};

/**
 * Middleware: Optional Authentication
 * If a valid token is provided, populates req.user.
 * If no token or invalid, leaves req.user = null and continues without failing.
 */
export const optionalAuth = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      req.user = null;
      return next();
    }

    const token = authHeader.split(" ")[1];

    if (process.env.NODE_ENV === "test" && token.startsWith("test-token-")) {
      const email = token.replace("test-token-", "").toLowerCase();
      const user = await User.findOne({ email });
      req.user = user || null;
      return next();
    }

    const firebaseAuth = getFirebaseAuth();
    if (!firebaseAuth) {
      req.user = null;
      return next();
    }

    const decodedToken = await firebaseAuth.verifyIdToken(token);
    const user = await User.findOne({
      $or: [{ firebaseUid: decodedToken.uid }, { email: decodedToken.email.toLowerCase() }],
    });

    req.user = user || null;
    req.firebaseUser = decodedToken;
    next();
  } catch (error) {
    req.user = null;
    next();
  }
};

/**
 * Middleware: Require Moderator or Admin Privileges
 * Strictly enforces server-controlled roles. Never trusts frontend claims.
 */
export const requireModerator = (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({ message: "Authentication required." });
  }

  const isMod =
    req.user.isModerator === true ||
    req.user.role === "moderator" ||
    req.user.role === "admin" ||
    isUserConfiguredAsModerator(req.user.email);

  if (!isMod) {
    return res.status(403).json({ message: "Forbidden: Moderator privileges required." });
  }

  req.isModerator = true;
  next();
};
