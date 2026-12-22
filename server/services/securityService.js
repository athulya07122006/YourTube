import crypto from "crypto";
import TrustedDevice from "../Modals/TrustedDevice.js";

export const normalizeIp = (rawIp) => {
  if (!rawIp || typeof rawIp !== "string") return "";
  let ip = rawIp.trim();
  if (!ip) return "";
  if (ip.startsWith("[") && ip.endsWith("]")) {
    ip = ip.slice(1, -1);
  }
  const zoneIdx = ip.indexOf("%");
  if (zoneIdx > 0) {
    ip = ip.slice(0, zoneIdx);
  }
  if (ip.toLowerCase().startsWith("::ffff:")) {
    ip = ip.slice(7);
  }
  if (ip === "::1" || ip === "0:0:0:0:0:0:0:1") {
    ip = "127.0.0.1";
  }
  return ip;
};

export const isPrivateOrLoopbackIp = (rawIp) => {
  const ip = normalizeIp(rawIp).toLowerCase();
  if (!ip) return true;
  if (ip === "::1" || ip === "::" || ip === "localhost" || ip === "0.0.0.0") return true;
  if (ip.startsWith("127.")) return true;
  if (ip.startsWith("10.")) return true;
  if (ip.startsWith("192.168.")) return true;
  if (ip.startsWith("169.254.")) return true;
  if (/^(fc|fd)[0-9a-f]{2}:/i.test(ip) || ip.startsWith("fe80:")) return true;
  const parts = ip.split(".");
  if (parts.length === 4) {
    const first = Number(parts[0]);
    const second = Number(parts[1]);
    if (first === 172 && second >= 16 && second <= 31) return true;
  }
  return false;
};

const extractRightmostForwardedIp = (headerValue) => {
  if (!headerValue || typeof headerValue !== "string") return "";
  const parts = headerValue
    .split(",")
    .map((part) => normalizeIp(part))
    .filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : "";
};

export const getClientIp = (req) => {
  // Prefer Express's trusted req.ip (computed using app.set("trust proxy", 1))
  if (req?.ip) {
    const trustedIp = normalizeIp(String(req.ip));
    if (trustedIp) return trustedIp;
  }

  // Fallback for non-Express objects (e.g. WebSocket handshakes or direct service calls):
  // take the rightmost proxy-appended entry from x-forwarded-for, never client-controlled leftmost entries.
  const remoteIp = normalizeIp(String(req?.socket?.remoteAddress || ""));
  const xff = req?.headers?.["x-forwarded-for"];
  if (xff && (!remoteIp || isPrivateOrLoopbackIp(rawIpOrEmpty(remoteIp)))) {
    const forwardedIp = extractRightmostForwardedIp(String(xff));
    if (forwardedIp) return forwardedIp;
  }

  return remoteIp || "127.0.0.1";
};

function rawIpOrEmpty(ip) {
  return ip || "";
}

/**
 * Parses user-agent header to extract browser, operating system, and human-friendly device name.
 */
export const parseUserAgent = (userAgentString = "") => {
  const ua = userAgentString || "";

  let browser = "Web Browser";
  if (/edg\//i.test(ua)) browser = "Microsoft Edge";
  else if (/chrome|crios/i.test(ua) && !/opr|opera/i.test(ua)) browser = "Google Chrome";
  else if (/firefox|fxios/i.test(ua)) browser = "Mozilla Firefox";
  else if (/safari/i.test(ua) && !/chrome|crios/i.test(ua)) browser = "Apple Safari";
  else if (/opr|opera/i.test(ua)) browser = "Opera";
  else if (/curl|postman|supertest/i.test(ua)) browser = "API Client";

  let os = "Desktop";
  if (/windows phone/i.test(ua)) os = "Windows Phone";
  else if (/windows nt 10/i.test(ua)) os = "Windows 10/11";
  else if (/windows nt/i.test(ua)) os = "Windows";
  else if (/android/i.test(ua)) os = "Android";
  else if (/iphone|ipad|ipod/i.test(ua)) os = "iOS";
  else if (/macintosh|mac os x/i.test(ua)) os = "macOS";
  else if (/linux/i.test(ua)) os = "Linux";

  const deviceName = `${browser} on ${os}`;

  return { browser, os, deviceName };
};

/**
 * Generates a cryptographically secure random device ID.
 */
export const generateSecureDeviceId = () => {
  return crypto.randomBytes(32).toString("hex");
};

/**
 * Generates a SHA-256 hash of a device ID.
 * The backend stores ONLY the hash, never plaintext device secrets.
 */
export const hashDeviceId = (deviceId) => {
  if (!deviceId) return null;
  return crypto.createHash("sha256").update(String(deviceId).trim()).digest("hex");
};

/**
 * Evaluates whether a login or authenticated request is from a recognized trusted device.
 * Triggers OTP verification if:
 * 1. Device ID is missing (when requireExistingDeviceId is true) or unrecognized/untrusted.
 * 2. Device was revoked.
 */
export const evaluateLoginSecurity = async (user, req, options = {}) => {
  const { requireExistingDeviceId = false } = options;

  let deviceId = req?.headers?.["x-device-id"] || req?.cookies?.yourtube_device_id;
  let isNewGeneratedId = false;
  const isMissingDeviceId = !deviceId || !String(deviceId).trim();
  const ip = getClientIp(req);
  const ua = parseUserAgent(req?.headers?.["user-agent"]);

  if (isMissingDeviceId) {
    if (requireExistingDeviceId) {
      return {
        status: "otp_required",
        reason: "Device identifier missing. Security verification required.",
        requiresOtp: true,
        isMissingDeviceId: true,
        isNewDevice: true,
        deviceTrusted: false,
        otpVerified: false,
        verificationState: {
          authenticated: true,
          deviceTrusted: false,
          otpVerified: false,
          requiresOtp: true,
        },
        deviceId: null,
        isNewGeneratedId: false,
        hashedDeviceId: null,
        deviceMetadata: {
          deviceName: ua.deviceName,
          browser: ua.browser,
          os: ua.os,
          ip,
        },
      };
    }
    deviceId = generateSecureDeviceId();
    isNewGeneratedId = true;
  } else {
    deviceId = String(deviceId).trim();
  }

  const hashedDeviceId = hashDeviceId(deviceId);

  // Find if this exact device is currently trusted for this user
  const matchingDevice = await TrustedDevice.findOne({
    user: user._id,
    hashedDeviceId,
  });

  const isDeviceTrusted = Boolean(
    !isNewGeneratedId &&
      matchingDevice &&
      matchingDevice.isTrusted &&
      !matchingDevice.isRevoked
  );

  const isNewDevice = !isDeviceTrusted;
  const otpVerified = Boolean(isDeviceTrusted && matchingDevice?.otpVerified !== false);
  const requiresOtp = isNewDevice;

  let reason = null;
  if (matchingDevice?.isRevoked) {
    reason = "Device access was revoked. Security verification required.";
  } else if (isNewDevice) {
    reason = "Unrecognized device. Security verification required.";
  }

  return {
    status: requiresOtp ? "otp_required" : "allowed",
    reason,
    requiresOtp,
    isMissingDeviceId: false,
    isNewDevice,
    deviceTrusted: isDeviceTrusted,
    otpVerified,
    verificationState: {
      authenticated: true,
      deviceTrusted: isDeviceTrusted,
      otpVerified,
      requiresOtp,
    },
    matchingDeviceId: matchingDevice?._id || null,
    deviceId,
    isNewGeneratedId,
    hashedDeviceId,
    deviceMetadata: {
      deviceName: ua.deviceName,
      browser: ua.browser,
      os: ua.os,
      ip,
    },
  };
};
