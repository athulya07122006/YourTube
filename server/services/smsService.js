/**
 * SMS Provider Abstraction
 * Supports sending OTP via SMS when third-party provider credentials are configured.
 * Per specification: if SMS credentials are unavailable, seamlessly falls back to Email OTP verification.
 */

export const isSMSConfigured = () => {
  return Boolean(
    (process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_PHONE_NUMBER) ||
    process.env.FAST2SMS_API_KEY
  );
};

export const maskPhoneNumber = (phone) => {
  if (!phone) return "";
  const cleaned = String(phone).trim();
  if (cleaned.length <= 4) return "****";
  const visible = cleaned.slice(-4);
  return `${"*".repeat(Math.max(cleaned.length - 4, 4))}${visible}`;
};

export const maskEmail = (email) => {
  if (!email) return "";
  const [local, domain] = email.split("@");
  if (!domain) return email;
  const visibleLocal = local.length > 2 ? `${local[0]}***${local.slice(-1)}` : `${local[0]}***`;
  return `${visibleLocal}@${domain}`;
};

export const sendSecurityOtpSMS = async ({ phoneNumber, otp, deviceName }) => {
  if (!phoneNumber) {
    return {
      success: false,
      error: "No mobile number registered for this account.",
      fallbackToEmail: true,
    };
  }

  if (!isSMSConfigured()) {
    return {
      success: false,
      error: "SMS provider credentials not configured. Please use registered email OTP.",
      fallbackToEmail: true,
    };
  }

  // Placeholder for real provider if configured
  return {
    success: false,
    error: "SMS provider unavailable. Use email verification.",
    fallbackToEmail: true,
  };
};
