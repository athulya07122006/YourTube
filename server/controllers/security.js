import crypto from "crypto";
import mongoose from "mongoose";
import TrustedDevice from "../Modals/TrustedDevice.js";
import LoginHistory from "../Modals/LoginHistory.js";
import OTPChallenge from "../Modals/OTPChallenge.js";
import User from "../Modals/Auth.js";
import {
  evaluateLoginSecurity,
  hashDeviceId,
  getApproximateLocation,
  isValidGeoValue,
  parseUserAgent,
} from "../services/securityService.js";
import {
  createAndSendOTPChallenge,
  resendOTP,
  verifyOTPChallenge,
} from "../services/otpService.js";
import { getThemeStateForUser } from "../services/themeService.js";
import { isBrevoConfigured } from "../services/mailer.js";

/**
 * Sets cross-site compatible HTTP-only device cookie without using it for authentication.
 */
const setDeviceCookie = (res, deviceId) => {
  if (!deviceId) return;
  const isProd = process.env.NODE_ENV === "production";
  res.cookie("yourtube_device_id", deviceId, {
    httpOnly: true,
    secure: isProd,
    sameSite: isProd ? "none" : "lax",
    maxAge: 365 * 24 * 60 * 60 * 1000, // 1 year
  });
};

/**
 * POST /auth/login-security/check (verifyAuth)
 * Evaluates whether current sign-in is from a recognized device & location.
 * Allows normal access if recognized; returns otp_required if new device/city/state.
 */
export const checkLoginSecurity = async (req, res) => {
  try {
    if (!req.user) {
      return res.status(401).json({ message: "Authentication required." });
    }

    const assessment = await evaluateLoginSecurity(req.user, req);

    // Set HTTP-only device identifier cookie if newly generated or missing
    setDeviceCookie(res, assessment.deviceId);

    if (assessment.status === "allowed") {
      // Update lastLoginAt and sync verified IP/location metadata when GeoIP resolved cleanly
      const deviceUpdate = {
        lastLoginAt: new Date(),
        otpVerified: true,
        ...(assessment.locationAvailable && assessment.deviceMetadata?.ip
          ? { ip: assessment.deviceMetadata.ip }
          : {}),
        ...(assessment.locationAvailable
          ? {
              city: assessment.deviceMetadata.city,
              state: assessment.deviceMetadata.state,
              country: assessment.deviceMetadata.country,
              locationVerified: true,
              locationVerifiedAt: new Date(),
            }
          : {}),
      };
      await TrustedDevice.updateOne(
        { user: req.user._id, hashedDeviceId: assessment.hashedDeviceId },
        { $set: deviceUpdate }
      );

      // Audit login history
      await LoginHistory.create({
        user: req.user._id,
        hashedDeviceId: assessment.hashedDeviceId,
        deviceName: assessment.deviceMetadata.deviceName,
        browser: assessment.deviceMetadata.browser,
        os: assessment.deviceMetadata.os,
        ip: assessment.deviceMetadata.ip,
        city: assessment.deviceMetadata.city,
        state: assessment.deviceMetadata.state,
        country: assessment.deviceMetadata.country,
        status: "allowed",
        reason: "Recognized trusted device and location.",
      });

      const themeState = getThemeStateForUser(req.user);
      const city = assessment.verificationState?.city || assessment.deviceMetadata?.city || "Unknown";
      const state = assessment.verificationState?.state || assessment.deviceMetadata?.state || "Unknown";

      return res.status(200).json({
        status: "allowed",
        message: "Login recognized and permitted.",
        deviceId: assessment.deviceId,
        otpVerified: true,
        locationVerified: Boolean(assessment.locationVerified),
        securityVerification: {
          deviceTrusted: true,
          otpVerified: true,
          locationVerified: Boolean(assessment.locationVerified),
          city,
          state,
        },
        themeState,
        user: {
          _id: req.user._id,
          email: req.user.email,
          name: req.user.name,
          channelname: req.user.channelname,
          image: req.user.image,
          plan: req.user.plan,
          planStartedAt: req.user.planStartedAt || null,
          planExpiresAt: req.user.planExpiresAt || null,
          isModerator: Boolean(req.user.isModerator),
          role: req.user.role || "user",
          otpVerified: true,
          locationVerified: Boolean(assessment.locationVerified),
          themePreference: req.user.themePreference || "auto",
          resolvedTheme: themeState.resolvedTheme,
        },
      });
    }

    // New device / new location detected -> Issue OTP challenge
    const preferredMethod = req.body?.deliveryMethod || "email";
    const verifiedRecipientEmail = (req.firebaseUser?.email || req.user.email || "")
      .trim()
      .toLowerCase();

    const otpResult = await createAndSendOTPChallenge({
      user: req.user,
      recipientEmail: verifiedRecipientEmail,
      reuseRecentChallenge: true,
      deviceMetadata: {
        ...assessment.deviceMetadata,
        deviceId: assessment.deviceId,
        hashedDeviceId: assessment.hashedDeviceId,
      },
      preferredMethod,
    });

    // Record login audit with status otp_required
    await LoginHistory.create({
      user: req.user._id,
      hashedDeviceId: assessment.hashedDeviceId,
      deviceName: assessment.deviceMetadata.deviceName,
      browser: assessment.deviceMetadata.browser,
      os: assessment.deviceMetadata.os,
      ip: assessment.deviceMetadata.ip,
      city: assessment.deviceMetadata.city,
      state: assessment.deviceMetadata.state,
      country: assessment.deviceMetadata.country,
      status: "otp_required",
      reason: otpResult.deliveryFailed
        ? `${assessment.reason} (OTP email delivery failed)`
        : assessment.reason,
    });

    const isTestMode = process.env.NODE_ENV === "test";
    const shouldEnforceStrictDelivery =
      !isTestMode ||
      isBrevoConfigured() ||
      otpResult.deliveryStatus === "invalid_recipient";

    if (otpResult.deliveryFailed && shouldEnforceStrictDelivery) {
      return res
        .status(otpResult.deliveryStatus === "invalid_recipient" ? 400 : 503)
        .json({
          status: "otp_delivery_failed",
          success: false,
          requiresOtp: true,
          reason: assessment.reason,
          ...(otpResult.challengeId ? { challengeId: otpResult.challengeId } : {}),
          deliveryMethod: otpResult.deliveryMethod,
          maskedDestination: otpResult.maskedDestination,
          expiresAt: otpResult.expiresAt,
          cooldownSeconds: 0,
          emailSent: false,
          deliveryFailed: true,
          deliveryStatus: otpResult.deliveryStatus || "failed",
          errorCode: otpResult.errorCode || "EMAIL_DELIVERY_FAILED",
          deviceId: assessment.deviceId,
          deviceMetadata: assessment.deviceMetadata,
          message:
            otpResult.publicError ||
            "Unable to send the OTP right now. Please try again later.",
        });
    }

    return res.status(200).json({
      status: "otp_required",
      reason: assessment.reason,
      challengeId: otpResult.challengeId,
      otpChallenge: {
        challengeId: otpResult.challengeId,
        deliveryMethod: otpResult.deliveryMethod,
        maskedDestination: otpResult.maskedDestination,
        expiresAt: otpResult.expiresAt,
        cooldownSeconds: otpResult.cooldownSeconds,
        ...(isTestMode && otpResult._testOtp ? { _testOtp: otpResult._testOtp } : {}),
      },
      deliveryMethod: otpResult.deliveryMethod,
      maskedDestination: otpResult.maskedDestination,
      expiresAt: otpResult.expiresAt,
      cooldownSeconds: otpResult.cooldownSeconds,
      emailSent: Boolean(otpResult.emailSent),
      deliveryFailed: Boolean(otpResult.deliveryFailed),
      deliveryStatus: otpResult.deliveryStatus || (otpResult.emailSent ? "sent" : "failed"),
      deviceId: assessment.deviceId,
      deviceMetadata: assessment.deviceMetadata,
      ...(isTestMode && otpResult._testOtp ? { _testOtp: otpResult._testOtp } : {}),
    });
  } catch (error) {
    console.error("checkLoginSecurity error:", error);
    return res.status(500).json({ message: "Unable to send the OTP right now. Please try again later." });
  }
};

/**
 * POST /auth/otp/send (verifyAuth or by challengeId)
 * Resends OTP for an active challenge with cooldown enforcement.
 */
export const sendOtp = async (req, res) => {
  try {
    const { challengeId } = req.body || {};
    if (!challengeId) {
      return res.status(400).json({ message: "Your OTP has expired. Please request a new one." });
    }

    // Determine user: either req.user from verifyAuth or challenge lookup
    let targetUser = req.user;
    if (!targetUser) {
      const challenge = await OTPChallenge.findOne({ challengeId }).populate("user");
      if (!challenge || !challenge.user) {
        return res.status(404).json({ message: "Your OTP has expired. Please request a new one." });
      }
      targetUser = challenge.user;
    }

    const verifiedRecipientEmail = req.firebaseUser?.email
      ? String(req.firebaseUser.email).trim().toLowerCase()
      : undefined;
    const resendResult = await resendOTP(challengeId, targetUser, {
      recipientEmail: verifiedRecipientEmail,
    });
    if (!resendResult.success) {
      if (resendResult.deliveryFailed) {
        return res.status(503).json({
          success: false,
          emailSent: false,
          deliveryFailed: true,
          deliveryStatus: resendResult.deliveryStatus || "failed",
          errorCode: resendResult.errorCode || "EMAIL_DELIVERY_FAILED",
          message: resendResult.error || "Unable to send the OTP right now. Please try again later.",
        });
      }
      return res.status(resendResult.cooldownActive ? 429 : 400).json({
        message: resendResult.error,
        cooldownActive: resendResult.cooldownActive,
        waitSeconds: resendResult.waitSeconds,
      });
    }

    const isTestMode = process.env.NODE_ENV === "test";
    const { _testOtp, ...cleanResult } = resendResult;

    return res.status(200).json({
      success: true,
      message: `Verification code resent to ${resendResult.maskedDestination}.`,
      ...cleanResult,
      ...(isTestMode && _testOtp ? { _testOtp } : {}),
    });
  } catch (error) {
    console.error("sendOtp error:", error);
    return res.status(500).json({ message: "Unable to send the OTP right now. Please try again later." });
  }
};

/**
 * POST /auth/otp/verify (verifyAuth or by challengeId)
 * Verifies submitted 6-digit OTP against stored hash.
 * On success, adds device to user's TrustedDevice list.
 */
export const verifyOtp = async (req, res) => {
  try {
    const challengeId = req.body?.challengeId;
    const otp = req.body?.otp || req.body?.submittedOtp;
    if (!challengeId || !otp || String(otp).trim().length === 0) {
      return res.status(400).json({ message: "Please enter the OTP." });
    }

    let targetUser = req.user;
    let challenge = await OTPChallenge.findOne({ challengeId });
    if (!challenge) {
      return res.status(404).json({ message: "Your OTP has expired. Please request a new one." });
    }

    if (!targetUser) {
      targetUser = await User.findById(challenge.user);
      if (!targetUser) {
        return res.status(404).json({ message: "Your OTP has expired. Please request a new one." });
      }
    } else if (challenge.user.toString() !== targetUser._id.toString()) {
      return res.status(403).json({ message: "Forbidden: Challenge belongs to another user." });
    }

    const verificationResult = await verifyOTPChallenge({
      challengeId,
      user: targetUser,
      submittedOtp: otp,
    });

    if (!verificationResult.success) {
      // Record failed attempt in history
      await LoginHistory.create({
        user: targetUser._id,
        hashedDeviceId: challenge.deviceMetadata?.hashedDeviceId,
        deviceName: challenge.deviceMetadata?.deviceName || "Unknown Device",
        ip: challenge.deviceMetadata?.ip,
        city: challenge.deviceMetadata?.city,
        state: challenge.deviceMetadata?.state,
        country: challenge.deviceMetadata?.country,
        status: verificationResult.isBlocked ? "blocked" : "otp_failed",
        reason: verificationResult.error,
      });

      const statusCode = verificationResult.isBlocked
        ? 429
        : verificationResult.isExpired
        ? 410
        : 400;

      return res.status(statusCode).json({
        success: false,
        message: verificationResult.error,
        remainingAttempts: verificationResult.remainingAttempts,
        isBlocked: verificationResult.isBlocked,
        isExpired: verificationResult.isExpired,
      });
    }

    // OTP verified successfully!
    const meta = verificationResult.deviceMetadata || challenge.deviceMetadata || {};
    const effectiveDeviceId = meta.deviceId || crypto.randomUUID();
    const hashedDeviceId = meta.hashedDeviceId || hashDeviceId(effectiveDeviceId);
    const hasVerifiedLocation = Boolean(isValidGeoValue(meta.city) && isValidGeoValue(meta.state));
    const verifiedAt = new Date();

    // Add or update TrustedDevice for this user (keeping OTP trust & location verification distinct)
    let trustedDevice = await TrustedDevice.findOne({
      user: targetUser._id,
      hashedDeviceId,
    });

    if (trustedDevice) {
      trustedDevice.isTrusted = true;
      trustedDevice.otpVerified = true;
      trustedDevice.otpVerifiedAt = verifiedAt;
      trustedDevice.isRevoked = false;
      trustedDevice.revokedAt = null;
      trustedDevice.lastLoginAt = verifiedAt;
      trustedDevice.city = meta.city || trustedDevice.city;
      trustedDevice.state = meta.state || trustedDevice.state;
      trustedDevice.ip = meta.ip || trustedDevice.ip;
      trustedDevice.locationVerified = hasVerifiedLocation;
      trustedDevice.locationVerifiedAt = hasVerifiedLocation ? verifiedAt : null;
      await trustedDevice.save();
    } else {
      trustedDevice = await TrustedDevice.create({
        user: targetUser._id,
        hashedDeviceId,
        deviceName: meta.deviceName || "Verified Device",
        browser: meta.browser || "Browser",
        os: meta.os || "OS",
        ip: meta.ip || null,
        city: meta.city || null,
        state: meta.state || null,
        country: meta.country || "India",
        otpVerified: true,
        otpVerifiedAt: verifiedAt,
        locationVerified: hasVerifiedLocation,
        locationVerifiedAt: hasVerifiedLocation ? verifiedAt : null,
        isTrusted: true,
        isRevoked: false,
        lastLoginAt: verifiedAt,
      });
    }

    // Record successful login history
    await LoginHistory.create({
      user: targetUser._id,
      hashedDeviceId,
      deviceName: meta.deviceName,
      browser: meta.browser,
      os: meta.os,
      ip: meta.ip,
      city: meta.city,
      state: meta.state,
      country: meta.country,
      status: "otp_verified",
      reason: "OTP verified successfully. Device trusted.",
    });

    // Set HTTP-only device cookie
    setDeviceCookie(res, meta.deviceId || effectiveDeviceId);

    const themeState = getThemeStateForUser(targetUser);

    return res.status(200).json({
      success: true,
      message: "Security verification successful. Device has been trusted.",
      deviceId: meta.deviceId || effectiveDeviceId,
      otpVerified: true,
      locationVerified: Boolean(trustedDevice.locationVerified),
      securityVerification: {
        deviceTrusted: true,
        otpVerified: true,
        locationVerified: Boolean(trustedDevice.locationVerified),
        city: trustedDevice.city || "Unknown",
        state: trustedDevice.state || "Unknown",
      },
      themeState,
      user: {
        _id: targetUser._id,
        email: targetUser.email,
        name: targetUser.name,
        channelname: targetUser.channelname,
        image: targetUser.image,
        plan: targetUser.plan,
        planStartedAt: targetUser.planStartedAt || null,
        planExpiresAt: targetUser.planExpiresAt || null,
        isModerator: Boolean(targetUser.isModerator),
        role: targetUser.role || "user",
        otpVerified: true,
        locationVerified: Boolean(trustedDevice.locationVerified),
        themePreference: targetUser.themePreference || "auto",
        resolvedTheme: themeState.resolvedTheme,
      },
    });
  } catch (error) {
    console.error("verifyOtp error:", error);
    return res.status(500).json({ message: "Something went wrong. Please check your connection and try again." });
  }
};

/**
 * GET /auth/verification-status (verifyAuth - allowed for verification checks)
 * Returns authoritative authentication, OTP, trusted device, and location verification state
 * from the backend database without issuing a new OTP challenge or mutating trust.
 */
export const getVerificationStatus = async (req, res) => {
  try {
    if (!req.user) {
      return res.status(401).json({ message: "Authentication required." });
    }

    const deviceId = req?.headers?.["x-device-id"] || req?.cookies?.yourtube_device_id;
    const hashedDeviceId = deviceId && String(deviceId).trim() ? hashDeviceId(deviceId) : null;

    if (hashedDeviceId) {
      const pendingChallenge = await OTPChallenge.findOne({
        user: req.user._id,
        "deviceMetadata.hashedDeviceId": hashedDeviceId,
        isUsed: false,
      }).sort({ createdAt: -1 });

      if (pendingChallenge) {
        const isExpired = new Date() > new Date(pendingChallenge.expiresAt);
        return res.status(200).json({
          authenticated: true,
          deviceTrusted: false,
          otpVerified: false,
          locationVerified: false,
          requiresOtp: true,
          challengeId: pendingChallenge.challengeId,
          isExpired,
          reason: isExpired
            ? "Your OTP has expired. Please request a new one."
            : "Device verification required. Please complete OTP verification to access protected resources.",
        });
      }
    }

    const assessment = await evaluateLoginSecurity(req.user, req, {
      requireExistingDeviceId: true,
      isLoginAttempt: false,
    });

    if (assessment.status === "allowed" && assessment.matchingDeviceId && assessment.locationAvailable) {
      const verifiedIp = assessment.deviceMetadata?.ip || null;
      await TrustedDevice.updateOne(
        { _id: assessment.matchingDeviceId },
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

    const themeState = getThemeStateForUser(req.user);

    return res.status(200).json({
      authenticated: true,
      status: assessment.status,
      deviceTrusted: Boolean(assessment.deviceTrusted),
      otpVerified: Boolean(assessment.otpVerified),
      locationVerified: Boolean(assessment.locationVerified),
      locationAvailable: Boolean(assessment.locationAvailable),
      requiresOtp: Boolean(assessment.requiresOtp),
      reason: assessment.reason || null,
      securityVerification: assessment.verificationState || {
        authenticated: true,
        deviceTrusted: Boolean(assessment.deviceTrusted),
        otpVerified: Boolean(assessment.otpVerified),
        locationVerified: Boolean(assessment.locationVerified),
        locationAvailable: Boolean(assessment.locationAvailable),
        requiresOtp: Boolean(assessment.requiresOtp),
        city: assessment.deviceMetadata?.city || "Unknown",
        state: assessment.deviceMetadata?.state || "Unknown",
      },
      user: {
        _id: req.user._id,
        email: req.user.email,
        name: req.user.name,
        channelname: req.user.channelname,
        image: req.user.image,
        plan: req.user.plan,
        planStartedAt: req.user.planStartedAt || null,
        planExpiresAt: req.user.planExpiresAt || null,
        isModerator: Boolean(req.user.isModerator),
        role: req.user.role || "user",
        otpVerified: Boolean(assessment.otpVerified),
        locationVerified: Boolean(assessment.locationVerified),
        themePreference: req.user.themePreference || "auto",
        resolvedTheme: themeState.resolvedTheme,
      },
    });
  } catch (error) {
    console.error("getVerificationStatus error:", error);
    return res.status(500).json({ message: "Failed to check verification status." });
  }
};

/**
 * GET /user/devices (verifyAuth)
 * Returns all active and trusted devices for authenticated user.
 */
export const getUserDevices = async (req, res) => {
  try {
    if (!req.user) {
      return res.status(401).json({ message: "Authentication required." });
    }

    const currentDeviceId = req.headers["x-device-id"] || req.cookies?.yourtube_device_id;
    const currentHashedId = currentDeviceId ? hashDeviceId(currentDeviceId) : null;

    const devices = await TrustedDevice.find({
      user: req.user._id,
      isRevoked: false,
    })
      .sort({ lastLoginAt: -1 })
      .lean();

    const formatted = devices.map((d) => ({
      _id: d._id,
      deviceName: d.deviceName,
      browser: d.browser,
      os: d.os,
      city: d.city,
      state: d.state,
      country: d.country,
      lastLoginAt: d.lastLoginAt,
      createdAt: d.createdAt,
      isTrusted: d.isTrusted,
      isCurrent: currentHashedId ? d.hashedDeviceId === currentHashedId : false,
    }));

    return res.status(200).json({
      success: true,
      devices: formatted,
    });
  } catch (error) {
    console.error("getUserDevices error:", error);
    return res.status(500).json({ message: "Failed to fetch devices." });
  }
};

/**
 * DELETE /user/devices/:id (verifyAuth)
 * Revokes a trusted device. Requires OTP on next sign-in from that device.
 */
export const revokeDevice = async (req, res) => {
  const { id } = req.params;
  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({ message: "Invalid device ID format." });
  }

  try {
    if (!req.user) {
      return res.status(401).json({ message: "Authentication required." });
    }

    const device = await TrustedDevice.findById(id);
    if (!device) {
      return res.status(404).json({ message: "Device record not found." });
    }

    // Strict ownership verification: cannot revoke another user's device
    if (device.user.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        message: "Forbidden: You cannot modify or revoke another user's device.",
      });
    }

    device.isRevoked = true;
    device.isTrusted = false;
    device.revokedAt = new Date();
    await device.save();

    return res.status(200).json({
      success: true,
      message: `Device "${device.deviceName}" revoked successfully.`,
      revokedDeviceId: device._id,
    });
  } catch (error) {
    console.error("revokeDevice error:", error);
    return res.status(500).json({ message: "Failed to revoke device." });
  }
};

/**
 * GET /user/login-history (verifyAuth)
 * Returns recent login history audit records for authenticated user.
 */
export const getLoginHistory = async (req, res) => {
  try {
    if (!req.user) {
      return res.status(401).json({ message: "Authentication required." });
    }

    const history = await LoginHistory.find({ user: req.user._id })
      .sort({ createdAt: -1 })
      .limit(30)
      .lean();

    return res.status(200).json({
      success: true,
      history,
    });
  } catch (error) {
    console.error("getLoginHistory error:", error);
    return res.status(500).json({ message: "Failed to fetch login history." });
  }
};
