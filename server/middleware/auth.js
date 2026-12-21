import { getFirebaseAuth } from "../config/firebaseAdmin.js";
import User from "../Modals/Auth.js";
import OTPChallenge from "../Modals/OTPChallenge.js";
import TrustedDevice from "../Modals/TrustedDevice.js";
import { evaluateLoginSecurity, hashDeviceId } from "../services/securityService.js";

const isUserConfiguredAsModerator = (email) => {
  if (!email) return false;
  const modEmails = (process.env.MODERATOR_EMAILS || "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return modEmails.includes(email.toLowerCase());
};

/**
 * Verifies that the incoming request or socket handshake originates from a
 * verified, non-revoked TrustedDevice whose location is authorized and has no
 * pending unused OTP challenge.
 */
export const verifyDeviceAndLocationTrust = async (req, user) => {
  const deviceId = req?.headers?.["x-device-id"] || req?.cookies?.yourtube_device_id;
  if (!deviceId || !String(deviceId).trim()) {
    return {
      allowed: false,
      reason: "Device verification required. Please complete OTP verification to access protected resources.",
      isMissingDeviceId: true,
    };
  }

  const hashedDeviceId = hashDeviceId(deviceId);

  // Any unused OTP challenge (even if expired) blocks access until resolved by a valid verification
  const pendingChallenge = await OTPChallenge.findOne({
    user: user._id,
    "deviceMetadata.hashedDeviceId": hashedDeviceId,
    isUsed: false,
  }).sort({ createdAt: -1 });

  if (pendingChallenge) {
    const isExpired = new Date() > new Date(pendingChallenge.expiresAt);
    return {
      allowed: false,
      reason: isExpired
        ? "Your OTP has expired. Please request a new one."
        : "Device verification required. Please complete OTP verification to access protected resources.",
      challengeId: pendingChallenge.challengeId,
      isExpired,
      deviceTrusted: false,
      otpVerified: false,
      locationVerified: false,
    };
  }

  const assessment = await evaluateLoginSecurity(user, req, {
    requireExistingDeviceId: true,
    isLoginAttempt: false,
  });

  if (assessment.status !== "allowed") {
    return {
      allowed: false,
      reason:
        assessment.reason ||
        "Device verification required. Please complete OTP verification to access protected resources.",
      isNewDevice: assessment.isNewDevice,
      isNewCity: assessment.isNewCity,
      isNewState: assessment.isNewState,
      isLocationUnavailable: assessment.isLocationUnavailable,
      deviceTrusted: Boolean(assessment.deviceTrusted),
      otpVerified: Boolean(assessment.otpVerified),
      locationVerified: Boolean(assessment.locationVerified),
      verificationState: assessment.verificationState,
    };
  }

  // Keep verified IP and location metadata fresh when a trusted session passes a verified GeoIP lookup
  if (assessment.matchingDeviceId && assessment.locationAvailable) {
    const verifiedIp = assessment.deviceMetadata?.ip || null;
    await TrustedDevice.updateOne(
      {
        _id: assessment.matchingDeviceId,
        $or: [
          { locationVerified: { $ne: true } },
          { otpVerified: { $ne: true } },
          ...(verifiedIp ? [{ ip: { $ne: verifiedIp } }] : []),
        ],
      },
      {
        $set: {
          otpVerified: true,
          locationVerified: true,
          locationVerifiedAt: new Date(),
          ...(verifiedIp ? { ip: verifiedIp } : {}),
          city: assessment.deviceMetadata.city,
          state: assessment.deviceMetadata.state,
          country: assessment.deviceMetadata.country,
        },
      }
    );
  }

  return {
    allowed: true,
    assessment,
    deviceTrusted: Boolean(assessment.deviceTrusted),
    otpVerified: Boolean(assessment.otpVerified),
    locationVerified: Boolean(assessment.locationVerified),
    verificationState: assessment.verificationState,
  };
};

/**
 * Middleware: Verify Firebase ID Token & Enforce Trusted Device + Location Verification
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
    const url = req.originalUrl || req.url || "";
    const isSecurityVerificationRoute =
      url.includes("/login-security") ||
      url.includes("/otp/") ||
      url.includes("/verification-status");

    // Testing hook: in test environment ONLY, allow mock tokens for automated test suites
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

      if (!isSecurityVerificationRoute) {
        const trust = await verifyDeviceAndLocationTrust(req, user);
        if (!trust.allowed) {
          return res.status(403).json({
            message: trust.reason,
            requiresOtp: true,
            deviceTrusted: Boolean(trust.deviceTrusted),
            otpVerified: Boolean(trust.otpVerified),
            locationVerified: Boolean(trust.locationVerified),
            ...(trust.challengeId ? { challengeId: trust.challengeId } : {}),
            ...(trust.isExpired ? { isExpired: true } : {}),
          });
        }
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

    // Prioritize verified email match first so account identity & OTP destination
    // always stay bound to the authenticating email even across Firebase UID changes.
    let user = await User.findOne({ email: lowerEmail });
    if (!user && uid) {
      user = await User.findOne({ firebaseUid: uid });
    }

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
      if (uid && user.firebaseUid !== uid) {
        const uidInUse = await User.exists({ firebaseUid: uid, _id: { $ne: user._id } });
        if (!uidInUse) {
          user.firebaseUid = uid;
          needsSave = true;
        }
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

    if (!isSecurityVerificationRoute) {
      const trust = await verifyDeviceAndLocationTrust(req, user);
      if (!trust.allowed) {
        return res.status(403).json({
          message: trust.reason,
          requiresOtp: true,
          deviceTrusted: Boolean(trust.deviceTrusted),
          otpVerified: Boolean(trust.otpVerified),
          locationVerified: Boolean(trust.locationVerified),
          ...(trust.challengeId ? { challengeId: trust.challengeId } : {}),
          ...(trust.isExpired ? { isExpired: true } : {}),
        });
      }
    }

    next();
  } catch (error) {
    console.error("verifyAuth error:", error);
    return res.status(500).json({ message: "Authentication processing error." });
  }
};

/**
 * Middleware: Optional Authentication
 * If a valid token is provided, populates req.user ONLY if the device is verified
 * (or on login/OTP endpoints themselves). Otherwise leaves req.user = null.
 */
export const optionalAuth = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      req.user = null;
      return next();
    }

    const token = authHeader.split(" ")[1];
    const urlPath = (req.originalUrl || req.url || "").split("?")[0];
    const isAuthBootstrapRoute =
      urlPath.endsWith("/login") || urlPath.includes("/otp/");

    let user = null;
    let firebaseUser = null;

    if (process.env.NODE_ENV === "test" && token.startsWith("test-token-")) {
      const email = token.replace("test-token-", "").toLowerCase();
      user = await User.findOne({ email });
      firebaseUser = { uid: "test-uid-" + email, email };
    } else {
      const firebaseAuth = getFirebaseAuth();
      if (!firebaseAuth) {
        req.user = null;
        return next();
      }

      const decodedToken = await firebaseAuth.verifyIdToken(token);
      const lowerEmail = decodedToken.email?.toLowerCase();
      user = lowerEmail ? await User.findOne({ email: lowerEmail }) : null;
      if (!user && decodedToken.uid) {
        user = await User.findOne({ firebaseUid: decodedToken.uid });
      }
      firebaseUser = decodedToken;
    }

    if (!user) {
      req.user = null;
      return next();
    }

    if (!isAuthBootstrapRoute) {
      const trust = await verifyDeviceAndLocationTrust(req, user);
      if (!trust.allowed) {
        req.user = null;
        return next();
      }
    }

    req.user = user;
    req.firebaseUser = firebaseUser;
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
