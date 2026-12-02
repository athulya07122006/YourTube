import crypto from "crypto";
import OTPChallenge from "../Modals/OTPChallenge.js";
import { sendSecurityOtpEmail } from "./mailer.js";
import { sendSecurityOtpSMS, maskEmail, maskPhoneNumber, isSMSConfigured } from "./smsService.js";

const OTP_SECRET_SALT = process.env.OTP_SECRET || "yourtube_production_otp_salt_2026";
const OTP_EXPIRY_MS = 5 * 60 * 1000; // 5 minutes
const RESEND_COOLDOWN_MS = 60 * 1000; // 60 seconds
const MAX_ATTEMPTS = 5;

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
}) => {
  const challengeId = crypto.randomUUID();
  const rawOtp = generateSecureOTP();
  const hashedOtp = hashOtp(rawOtp);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + OTP_EXPIRY_MS);

  // Invalidate any previous unused active challenges for this user
  await OTPChallenge.updateMany(
    { user: user._id, isUsed: false },
    { $set: { isUsed: true } }
  );

  let deliveryMethod = preferredMethod;
  let destination = user.email;

  if (preferredMethod === "sms") {
    if (user.phoneNumber && isSMSConfigured()) {
      deliveryMethod = "sms";
      destination = user.phoneNumber;
    } else {
      // Fallback to email per requirement
      deliveryMethod = "email";
      destination = user.email;
    }
  }

  // Create challenge record in DB (stores ONLY hashed OTP)
  const challenge = await OTPChallenge.create({
    user: user._id,
    challengeId,
    hashedOtp,
    deliveryMethod,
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
      toEmail: user.email,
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
      destination = user.email;
      challenge.deliveryMethod = "email";
      challenge.destination = user.email;
      await challenge.save();

      dispatchResult = await sendSecurityOtpEmail({
        toEmail: user.email,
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

  // For unit tests: in test mode, return testOtp for assertion purposes ONLY
  const isTestMode = process.env.NODE_ENV === "test";
  const emailSent = Boolean(dispatchResult?.success);

  if (!emailSent) {
    // Allow immediate resend when initial delivery failed instead of enforcing a 60s cooldown
    challenge.lastSentAt = new Date(0);
    await challenge.save();
  }

  return {
    challengeId,
    deliveryMethod,
    maskedDestination: deliveryMethod === "email" ? maskEmail(user.email) : maskPhoneNumber(user.phoneNumber),
    expiresAt,
    cooldownSeconds: emailSent ? 60 : 0,
    emailSent,
    deliveryFailed: !emailSent,
    emailError: isTestMode ? (dispatchResult?.error || null) : null,
    ...(isTestMode ? { _testOtp: rawOtp } : {}),
  };
};

/**
 * Resends OTP for an active challenge with cooldown and rate limiting.
 */
export const resendOTP = async (challengeId, user) => {
  const challenge = await OTPChallenge.findOne({ challengeId, user: user._id });
  if (!challenge) {
    return { success: false, error: "Your OTP has expired. Please request a new one." };
  }

  if (challenge.isUsed) {
    return { success: false, error: "Your OTP has expired. Please request a new one." };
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
  challenge.expiresAt = new Date(now.getTime() + OTP_EXPIRY_MS);
  challenge.lastSentAt = now;
  challenge.attempts = 0; // reset attempts for fresh code
  await challenge.save();

  let dispatchResult = null;
  if (challenge.deliveryMethod === "email") {
    dispatchResult = await sendSecurityOtpEmail({
      toEmail: user.email,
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
    challenge.lastSentAt = new Date(0);
    await challenge.save();
    return {
      success: false,
      deliveryFailed: true,
      error: "Unable to send the OTP right now. Please try again later.",
    };
  }

  return {
    success: true,
    challengeId,
    maskedDestination: maskEmail(user.email),
    expiresAt: challenge.expiresAt,
    cooldownSeconds: 60,
    emailSent: true,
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
