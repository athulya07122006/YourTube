import crypto from "crypto";
import OTPChallenge from "../Modals/OTPChallenge.js";
import { sendSecurityOtpEmail } from "./mailer.js";
import { sendSecurityOtpSMS, maskEmail, maskPhoneNumber, isSMSConfigured } from "./smsService.js";

const OTP_SECRET_SALT = process.env.OTP_SECRET || "yourtube_production_otp_salt_2026";
const OTP_EXPIRY_MS = 5 * 60 * 1000; // 5 minutes
const RESEND_COOLDOWN_MS = 60 * 1000; // 60 seconds
const MAX_ATTEMPTS = 5;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const normalizeEmail = (value = "") => String(value || "").trim().toLowerCase();
const normalizeLocationValue = (value = "") => String(value || "").trim().toLowerCase();

/**
 * Hashes OTP with secret salt before database persistence.
 * Never stores plaintext OTPs in database.
 */
export const hashOtp = (otp) => {
  return crypto
    .createHash("sha256")
    .update(`${String(otp).trim()}:${OTP_SECRET_SALT}`)
    .digest("hex");
};

/**
 * Generates a cryptographically secure 6-digit numeric OTP.
 */
export const generateSecureOTP = () => {
  return crypto.randomInt(100000, 1000000).toString();
};

/**
 * Creates and dispatches an OTP challenge for unrecognized device or location.
 */
export const createAndSendOTPChallenge = async ({
  user,
  deviceMetadata,
  preferredMethod = "email",
  recipientEmail,
  reuseRecentChallenge = false,
}) => {
  const isTestMode = process.env.NODE_ENV === "test";
  const resolvedEmail = normalizeEmail(recipientEmail || user?.email);

  let deliveryMethod = preferredMethod;
  let destination = resolvedEmail;

  if (preferredMethod === "sms") {
    if (user?.phoneNumber && isSMSConfigured()) {
      deliveryMethod = "sms";
      destination = user.phoneNumber;
    } else {
      // Fallback to email per requirement
      deliveryMethod = "email";
      destination = resolvedEmail;
    }
  }

  if (deliveryMethod === "email" && (!resolvedEmail || !EMAIL_PATTERN.test(resolvedEmail))) {
    console.warn(
      `[OTP] Cannot issue email OTP challenge for user=${user?._id || "unknown"}: missing or invalid recipient email.`
    );
    return {
      challengeId: null,
      deliveryMethod: "email",
      maskedDestination: "",
      expiresAt: null,
      cooldownSeconds: 0,
      emailSent: false,
      deliveryFailed: true,
      deliveryStatus: "invalid_recipient",
      errorCode: "INVALID_RECIPIENT_EMAIL",
      publicError: "Unable to send verification OTP because no valid email address is associated with this account.",
      emailError: isTestMode ? "Valid recipient email is required." : null,
    };
  }

  const now = new Date();

  // Prevent duplicate concurrent auth syncs from invalidating an OTP email that was just sent cleanly
  if (reuseRecentChallenge && deliveryMethod === "email" && deviceMetadata?.hashedDeviceId) {
    const activeSentChallenge = await OTPChallenge.findOne({
      user: user._id,
      isUsed: false,
      deliveryMethod: "email",
      deliveryStatus: "sent",
      destination: resolvedEmail,
      "deviceMetadata.hashedDeviceId": deviceMetadata.hashedDeviceId,
      expiresAt: { $gt: now },
      lastSentAt: { $gt: new Date(now.getTime() - RESEND_COOLDOWN_MS) },
    }).sort({ createdAt: -1 });

    if (
      activeSentChallenge &&
      (activeSentChallenge.attempts || 0) < (activeSentChallenge.maxAttempts || MAX_ATTEMPTS) &&
      normalizeLocationValue(activeSentChallenge.deviceMetadata?.city) ===
        normalizeLocationValue(deviceMetadata?.city) &&
      normalizeLocationValue(activeSentChallenge.deviceMetadata?.state) ===
        normalizeLocationValue(deviceMetadata?.state)
    ) {
      const elapsedMs = now.getTime() - new Date(activeSentChallenge.lastSentAt).getTime();
      const cooldownSeconds = Math.max(1, Math.ceil((RESEND_COOLDOWN_MS - elapsedMs) / 1000));
      return {
        challengeId: activeSentChallenge.challengeId,
        deliveryMethod: activeSentChallenge.deliveryMethod,
        maskedDestination: maskEmail(resolvedEmail),
        expiresAt: activeSentChallenge.expiresAt,
        cooldownSeconds,
        emailSent: true,
        deliveryFailed: false,
        deliveryStatus: "sent",
        reused: true,
        emailError: null,
      };
    }
  }

  const challengeId = crypto.randomUUID();
  const rawOtp = generateSecureOTP();
  const hashedOtp = hashOtp(rawOtp);
  const expiresAt = new Date(now.getTime() + OTP_EXPIRY_MS);

  // Invalidate any previous unused active challenges for this user
  await OTPChallenge.updateMany(
    { user: user._id, isUsed: false },
    { $set: { isUsed: true } }
  );

  // Create challenge record in DB (stores ONLY hashed OTP)
  const challenge = await OTPChallenge.create({
    user: user._id,
    challengeId,
    hashedOtp,
    deliveryMethod,
    deliveryStatus: "pending",
    destination,
    attempts: 0,
    maxAttempts: MAX_ATTEMPTS,
    isUsed: false,
    expiresAt,
    lastSentAt: now,
    deviceMetadata,
  });

  // Dispatch OTP
  let dispatchResult = null;
  if (deliveryMethod === "email") {
    dispatchResult = await sendSecurityOtpEmail({
      toEmail: resolvedEmail,
      otp: rawOtp, // transmitted securely in email, never stored
      userName: user.name || user.channelname || "Subscriber",
      deviceName: deviceMetadata?.deviceName || "New Device",
      city: deviceMetadata?.city || "Unknown City",
      state: deviceMetadata?.state || "Unknown State",
      country: deviceMetadata?.country || "India",
      expiryMinutes: 5,
    });
  } else {
    dispatchResult = await sendSecurityOtpSMS({
      phoneNumber: user.phoneNumber,
      otp: rawOtp,
      deviceName: deviceMetadata?.deviceName || "New Device",
    });

    // If SMS fails, fallback to email
    if (!dispatchResult.success && dispatchResult.fallbackToEmail) {
      deliveryMethod = "email";
      destination = resolvedEmail;
      challenge.deliveryMethod = "email";
      challenge.destination = resolvedEmail;
      await challenge.save();

      dispatchResult = await sendSecurityOtpEmail({
        toEmail: resolvedEmail,
        otp: rawOtp,
        userName: user.name || user.channelname || "Subscriber",
        deviceName: deviceMetadata?.deviceName || "New Device",
        city: deviceMetadata?.city || "Unknown City",
        state: deviceMetadata?.state || "Unknown State",
        country: deviceMetadata?.country || "India",
        expiryMinutes: 5,
      });
    }
  }

  const emailSent = Boolean(dispatchResult?.success);
  const deliveryStatus = emailSent ? "sent" : dispatchResult?.status || "failed";
  const isNotConfigured = deliveryStatus === "not_configured";

  if (!emailSent) {
    console.warn(
      `[OTP] Security OTP email delivery failed for user=${user._id} destination=${maskEmail(resolvedEmail)} status=${deliveryStatus}`
    );
    // Allow immediate resend when initial delivery failed instead of enforcing a 60s cooldown
    challenge.deliveryStatus = "failed";
    challenge.lastSentAt = new Date(0);
    await challenge.save();
  } else {
    challenge.deliveryStatus = "sent";
    await challenge.save();
  }

  return {
    challengeId,
    deliveryMethod,
    maskedDestination: deliveryMethod === "email" ? maskEmail(resolvedEmail) : maskPhoneNumber(user.phoneNumber),
    expiresAt,
    cooldownSeconds: emailSent ? 60 : 0,
    emailSent,
    deliveryFailed: !emailSent,
    deliveryStatus,
    errorCode: emailSent
      ? null
      : isNotConfigured
      ? "EMAIL_NOT_CONFIGURED"
      : "EMAIL_DELIVERY_FAILED",
    publicError: emailSent
      ? null
      : isNotConfigured
      ? "Email delivery is not configured for OTP verification right now."
      : "Unable to send the OTP right now. Please try again later.",
    emailError: isTestMode ? (dispatchResult?.error || null) : null,
    ...(isTestMode ? { _testOtp: rawOtp } : {}),
  };
};

/**
 * Resends OTP for an active challenge with cooldown and rate limiting.
 */
export const resendOTP = async (challengeId, user, options = {}) => {
  const challenge = await OTPChallenge.findOne({ challengeId, user: user._id });
  if (!challenge) {
    return { success: false, error: "Your OTP has expired. Please request a new one." };
  }

  if (challenge.isUsed) {
    return { success: false, error: "Your OTP has expired. Please request a new one." };
  }

  const resolvedEmail = normalizeEmail(
    options?.recipientEmail || challenge.destination || user?.email
  );
  if (!resolvedEmail || !EMAIL_PATTERN.test(resolvedEmail)) {
    return {
      success: false,
      deliveryFailed: true,
      deliveryStatus: "invalid_recipient",
      error: "Unable to send the OTP because the account email address is missing or invalid.",
    };
  }

  const now = new Date();
  const timeSinceLastSend = now.getTime() - new Date(challenge.lastSentAt).getTime();
  if (timeSinceLastSend < RESEND_COOLDOWN_MS) {
    const waitSeconds = Math.ceil((RESEND_COOLDOWN_MS - timeSinceLastSend) / 1000);
    return {
      success: false,
      cooldownActive: true,
      error: `Please wait ${waitSeconds} seconds before requesting a new code.`,
      waitSeconds,
    };
  }

  // Generate new OTP, update hash and reset timer
  const rawOtp = generateSecureOTP();
  challenge.hashedOtp = hashOtp(rawOtp);
  challenge.destination = resolvedEmail;
  challenge.deliveryStatus = "pending";
  challenge.expiresAt = new Date(now.getTime() + OTP_EXPIRY_MS);
  challenge.lastSentAt = now;
  challenge.attempts = 0; // reset attempts for fresh code
  await challenge.save();

  let dispatchResult = null;
  if (challenge.deliveryMethod === "email") {
    dispatchResult = await sendSecurityOtpEmail({
      toEmail: resolvedEmail,
      otp: rawOtp,
      userName: user.name || user.channelname || "Subscriber",
      deviceName: challenge.deviceMetadata?.deviceName || "New Device",
      city: challenge.deviceMetadata?.city || "Unknown City",
      state: challenge.deviceMetadata?.state || "Unknown State",
      country: challenge.deviceMetadata?.country || "India",
      expiryMinutes: 5,
    });
  }

  const isTestMode = process.env.NODE_ENV === "test";

  if (!dispatchResult || !dispatchResult.success) {
    const deliveryStatus = dispatchResult?.status || "failed";
    const isNotConfigured = deliveryStatus === "not_configured";
    console.warn(
      `[OTP] Resend OTP failed for user=${user._id} destination=${maskEmail(resolvedEmail)} status=${deliveryStatus}`
    );
    challenge.deliveryStatus = "failed";
    challenge.lastSentAt = new Date(0);
    await challenge.save();
    return {
      success: false,
      deliveryFailed: true,
      deliveryStatus,
      errorCode: isNotConfigured ? "EMAIL_NOT_CONFIGURED" : "EMAIL_DELIVERY_FAILED",
      error: isNotConfigured
        ? "Email delivery is not configured for OTP verification right now."
        : "Unable to send the OTP right now. Please try again later.",
    };
  }

  challenge.deliveryStatus = "sent";
  await challenge.save();

  return {
    success: true,
    challengeId,
    maskedDestination: maskEmail(resolvedEmail),
    expiresAt: challenge.expiresAt,
    cooldownSeconds: 60,
    emailSent: true,
    deliveryStatus: "sent",
    ...(isTestMode ? { _testOtp: rawOtp } : {}),
  };
};

/**
 * Verifies submitted OTP against stored hash.
 * Enforces:
 * - 5 minute expiration.
 * - Maximum 5 attempts.
 * - Single-use prevention.
 */
export const verifyOTPChallenge = async ({ challengeId, user, submittedOtp }) => {
  if (!submittedOtp || String(submittedOtp).trim().length === 0) {
    return { success: false, error: "Please enter the OTP.", isMissing: true };
  }

  if (String(submittedOtp).trim().length !== 6) {
    return { success: false, error: "Incorrect OTP. Please try again.", isInvalid: true };
  }

  const challenge = await OTPChallenge.findOne({ challengeId, user: user._id });
  if (!challenge) {
    return { success: false, error: "Your OTP has expired. Please request a new one.", isNotFound: true };
  }

  // 1. Check max attempts (Lockout enforcement)
  if (challenge.attempts >= challenge.maxAttempts) {
    challenge.isUsed = true;
    await challenge.save();
    return {
      success: false,
      error: "Too many incorrect attempts. Please try again later.",
      isBlocked: true,
    };
  }

  // 2. Check if already used
  if (challenge.isUsed) {
    return {
      success: false,
      error: "Your OTP has expired. Please request a new one.",
      isUsed: true,
    };
  }

  // 3. Check expiration
  if (new Date() > new Date(challenge.expiresAt)) {
    challenge.isUsed = true;
    await challenge.save();
    return {
      success: false,
      error: "Your OTP has expired. Please request a new one.",
      isExpired: true,
    };
  }

  // 4. Verify hashed OTP match
  const candidateHash = hashOtp(submittedOtp);
  if (candidateHash !== challenge.hashedOtp) {
    challenge.attempts += 1;
    await challenge.save();
    const remaining = challenge.maxAttempts - challenge.attempts;
    if (remaining <= 0) {
      challenge.isUsed = true;
      await challenge.save();
      return {
        success: false,
        error: "Too many incorrect attempts. Please try again later.",
        isBlocked: true,
        remainingAttempts: 0,
      };
    }
    return {
      success: false,
      error: "Incorrect OTP. Please try again.",
      remainingAttempts: remaining,
    };
  }

  // 5. Success: mark used to prevent reuse
  challenge.isUsed = true;
  await challenge.save();

  return {
    success: true,
    deviceMetadata: challenge.deviceMetadata,
  };
};
