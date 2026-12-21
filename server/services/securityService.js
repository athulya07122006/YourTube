import crypto from "crypto";
import TrustedDevice from "../Modals/TrustedDevice.js";

const GEO_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour
const GEO_TIMEOUT_MS = 3500;
const GEO_CACHE_MAX_ENTRIES = 2000;
const geoCache = new Map();

export const clearGeoCache = () => {
  geoCache.clear();
};

const INVALID_GEO_VALUES = new Set([
  "",
  "unknown",
  "unknown city",
  "unknown state",
  "null",
  "undefined",
  "n/a",
  "na",
  "none",
  "xx",
]);

export const isValidGeoValue = (value) => {
  if (typeof value !== "string") return false;
  const trimmed = value.trim().toLowerCase();
  return trimmed.length > 0 && !INVALID_GEO_VALUES.has(trimmed);
};

const safeDecodeHeader = (value) => {
  if (!value || typeof value !== "string") return "";
  const trimmed = value.trim();
  try {
    return decodeURIComponent(trimmed);
  } catch {
    return trimmed;
  }
};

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
  if (xff && (!remoteIp || isPrivateOrLoopbackIp(remoteIp))) {
    const forwardedIp = extractRightmostForwardedIp(String(xff));
    if (forwardedIp) return forwardedIp;
  }

  return remoteIp || "127.0.0.1";
};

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

const fetchGeoJson = async (url) => {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), GEO_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const contentType = response.headers?.get?.("content-type") || "";
    if (contentType && !contentType.toLowerCase().includes("json")) {
      return null;
    }
    const data = await response.json().catch(() => null);
    return data && typeof data === "object" ? data : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
};

/**
 * Resolves city, state/region, and country for a public IP via free HTTPS geolocation APIs.
 * Results are cached in memory for 1 hour to minimize external lookups.
 */
export const resolveIpGeolocation = async (ip) => {
  const normalizedIp = normalizeIp(ip);
  if (!normalizedIp || isPrivateOrLoopbackIp(normalizedIp)) {
    return null;
  }

  const cached = geoCache.get(normalizedIp);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  let resolved = null;

  // Primary free HTTPS provider: ipwho.is
  const primary = await fetchGeoJson(`https://ipwho.is/${encodeURIComponent(normalizedIp)}`);
  if (primary && primary.success !== false && isValidGeoValue(primary.city) && isValidGeoValue(primary.region)) {
    resolved = {
      city: primary.city.trim(),
      state: primary.region.trim(),
      country: isValidGeoValue(primary.country) ? primary.country.trim() : "Unknown",
    };
  }

  // Fallback free HTTPS provider: ipapi.co
  if (!resolved) {
    const secondary = await fetchGeoJson(`https://ipapi.co/${encodeURIComponent(normalizedIp)}/json/`);
    if (secondary && !secondary.error && isValidGeoValue(secondary.city) && isValidGeoValue(secondary.region)) {
      resolved = {
        city: secondary.city.trim(),
        state: secondary.region.trim(),
        country: isValidGeoValue(secondary.country_name)
          ? secondary.country_name.trim()
          : isValidGeoValue(secondary.country)
          ? secondary.country.trim()
          : "Unknown",
      };
    }
  }

  // Fallback free HTTPS provider: geojs.io (high availability on shared cloud NAT IPs)
  if (!resolved) {
    const tertiary = await fetchGeoJson(`https://get.geojs.io/v1/ip/geo/${encodeURIComponent(normalizedIp)}.json`);
    if (tertiary && isValidGeoValue(tertiary.city) && isValidGeoValue(tertiary.region)) {
      resolved = {
        city: tertiary.city.trim(),
        state: tertiary.region.trim(),
        country: isValidGeoValue(tertiary.country) ? tertiary.country.trim() : "Unknown",
      };
    }
  }

  // Fallback free HTTPS provider: freeipapi.com
  if (!resolved) {
    const quaternary = await fetchGeoJson(`https://freeipapi.com/api/json/${encodeURIComponent(normalizedIp)}`);
    if (quaternary && isValidGeoValue(quaternary.cityName) && isValidGeoValue(quaternary.regionName)) {
      resolved = {
        city: quaternary.cityName.trim(),
        state: quaternary.regionName.trim(),
        country: isValidGeoValue(quaternary.countryName) ? quaternary.countryName.trim() : "Unknown",
      };
    }
  }

  if (resolved) {
    if (geoCache.size >= GEO_CACHE_MAX_ENTRIES) {
      const oldestKey = geoCache.keys().next().value;
      if (oldestKey) geoCache.delete(oldestKey);
    }
    geoCache.set(normalizedIp, {
      value: resolved,
      expiresAt: Date.now() + GEO_CACHE_TTL_MS,
    });
  }

  return resolved;
};

/**
 * Extracts client IP and resolves approximate geolocation (city, state, country).
 * - Honors x-test-* headers ONLY when NODE_ENV === "test".
 * - Ignores client-spoofable headers (such as x-client-city).
 * - Resolves location from trusted edge proxy headers or server-side IP geolocation.
 */
export const getApproximateLocation = async (req) => {
  const headers = req?.headers || {};

  // Test overrides: strictly restricted to NODE_ENV === "test"
  if (process.env.NODE_ENV === "test") {
    const testCity = headers["x-test-city"];
    const testState = headers["x-test-state"];
    const testCountry = headers["x-test-country"];
    const testIp = headers["x-test-ip"];

    if (testCity || testState) {
      const validCity = isValidGeoValue(testCity) ? String(testCity).trim() : "Unknown";
      const validState = isValidGeoValue(testState) ? String(testState).trim() : "Unknown";
      const locationAvailable = isValidGeoValue(validCity) && isValidGeoValue(validState);
      return {
        ip: normalizeIp(testIp) || getClientIp(req),
        city: validCity,
        state: validState,
        country: isValidGeoValue(testCountry) ? String(testCountry).trim() : "India",
        locationAvailable,
      };
    }

    if (testIp) {
      const resolvedTestIp = normalizeIp(testIp);
      const geoFromTestIp = await resolveIpGeolocation(resolvedTestIp);
      if (geoFromTestIp) {
        return {
          ip: resolvedTestIp,
          city: geoFromTestIp.city,
          state: geoFromTestIp.state,
          country: geoFromTestIp.country,
          locationAvailable: true,
        };
      }
      return {
        ip: resolvedTestIp || "127.0.0.1",
        city: "Unknown",
        state: "Unknown",
        country: "Unknown",
        locationAvailable: false,
      };
    }
  }

  const ip = getClientIp(req);

  // Trusted platform reverse-proxy geolocation headers (Render / Cloudflare / Vercel / AppEngine)
  const proxyCity = safeDecodeHeader(
    headers["x-vercel-ip-city"] || headers["cf-ipcity"] || headers["x-appengine-city"] || ""
  );
  const proxyRegion = safeDecodeHeader(
    headers["x-vercel-ip-country-region"] || headers["cf-region"] || headers["x-appengine-region"] || ""
  );
  const proxyCountry = safeDecodeHeader(
    headers["x-vercel-ip-country"] || headers["cf-ipcountry"] || headers["x-appengine-country"] || ""
  );

  if (isValidGeoValue(proxyCity) && isValidGeoValue(proxyRegion)) {
    return {
      ip,
      city: proxyCity,
      state: proxyRegion,
      country: isValidGeoValue(proxyCountry) ? proxyCountry : "India",
      locationAvailable: true,
    };
  }

  // Server-side IP geolocation for public IPs (production & real reverse-proxied requests)
  const geo = await resolveIpGeolocation(ip);
  if (geo) {
    return {
      ip,
      city: geo.city,
      state: geo.state,
      country: geo.country,
      locationAvailable: true,
    };
  }

  // Fallback when geolocation is unavailable or IP is local/private
  return {
    ip,
    city: "Unknown",
    state: "Unknown",
    country: isValidGeoValue(proxyCountry) ? proxyCountry : "Unknown",
    locationAvailable: false,
  };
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
 * Evaluates whether a login or authenticated request is from a recognized trusted device and location.
 * Triggers OTP verification if:
 * 1. Device ID is missing (when requireExistingDeviceId is true) or unrecognized/untrusted.
 * 2. Device was revoked.
 * 3. City is unseen/new for this user.
 * 4. State is unseen/new for this user.
 * 5. Geolocation is unavailable/invalid and cannot confirm a previously verified location/session.
 */
export const evaluateLoginSecurity = async (user, req, options = {}) => {
  const { requireExistingDeviceId = false, isLoginAttempt = true } = options;

  let deviceId = req?.headers?.["x-device-id"] || req?.cookies?.yourtube_device_id;
  let isNewGeneratedId = false;
  const isMissingDeviceId = !deviceId || !String(deviceId).trim();

  if (isMissingDeviceId) {
    if (requireExistingDeviceId) {
      const location = await getApproximateLocation(req);
      const ua = parseUserAgent(req?.headers?.["user-agent"]);
      return {
        status: "otp_required",
        reason: "Device identifier missing. Security verification required.",
        requiresOtp: true,
        isMissingDeviceId: true,
        isNewDevice: true,
        isNewCity: false,
        isNewState: false,
        isLocationUnavailable: !location.locationAvailable,
        deviceId: null,
        isNewGeneratedId: false,
        hashedDeviceId: null,
        deviceMetadata: {
          deviceName: ua.deviceName,
          browser: ua.browser,
          os: ua.os,
          ip: location.ip,
          city: location.city,
          state: location.state,
          country: location.country,
        },
      };
    }
    deviceId = generateSecureDeviceId();
    isNewGeneratedId = true;
  } else {
    deviceId = String(deviceId).trim();
  }

  const hashedDeviceId = hashDeviceId(deviceId);
  const location = await getApproximateLocation(req);
  const ua = parseUserAgent(req?.headers?.["user-agent"]);

  const currentCity = location.city?.trim() || "Unknown";
  const currentState = location.state?.trim() || "Unknown";
  const hasValidLocation = Boolean(location.locationAvailable && isValidGeoValue(currentCity) && isValidGeoValue(currentState));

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

  // Retrieve all trusted, non-revoked devices for this user to check known verified locations
  const allUserTrustedDevices = await TrustedDevice.find({
    user: user._id,
    isTrusted: true,
    isRevoked: false,
  });

  const knownCities = allUserTrustedDevices
    .map((d) => d.city?.trim())
    .filter((c) => isValidGeoValue(c))
    .map((c) => c.toLowerCase());

  const knownStates = allUserTrustedDevices
    .map((d) => d.state?.trim())
    .filter((s) => isValidGeoValue(s))
    .map((s) => s.toLowerCase());

  let isNewDevice = !isDeviceTrusted;
  let isNewCity = false;
  let isNewState = false;
  let isLocationUnavailable = false;
  const storedDeviceLocationVerified = Boolean(
    isDeviceTrusted &&
      (matchingDevice?.locationVerified ||
        (isValidGeoValue(matchingDevice?.city) && isValidGeoValue(matchingDevice?.state)))
  );

  if (hasValidLocation) {
    if (allUserTrustedDevices.length > 0) {
      if (knownCities.length === 0 || !knownCities.includes(currentCity.toLowerCase())) {
        isNewCity = true;
      }
      if (knownStates.length === 0 || !knownStates.includes(currentState.toLowerCase())) {
        isNewState = true;
      }
    }
  } else {
    // Geolocation is temporarily unavailable or invalid: NEVER treat "Unknown" as a new trusted city/state match.
    // Separate OTP device trust from GeoIP availability: if THIS exact OTP-trusted device at THIS exact IP
    // has already been verified, preserve session continuity across temporary GeoIP provider outages/reloads.
    // Unverified devices or requests arriving from a different IP still fail closed.
    const isLoopback = isPrivateOrLoopbackIp(location.ip);
    const hasExistingVerifiedLocations = knownCities.length > 0 || knownStates.length > 0;
    const sameIpAsTrustedDevice = Boolean(matchingDevice?.ip && matchingDevice.ip === location.ip);
    const trustedSameIpSession = Boolean(isDeviceTrusted && sameIpAsTrustedDevice);

    if (!isLoopback && !trustedSameIpSession && isLoginAttempt) {
      // Fresh login from an untrusted device or unverified/different public IP cannot verify location -> require OTP
      isLocationUnavailable = true;
    } else if (!trustedSameIpSession && (hasExistingVerifiedLocations || !sameIpAsTrustedDevice)) {
      // Different IP or untrusted device during a GeoIP outage must fail closed
      isLocationUnavailable = true;
    }
  }

  const requiresOtp = isNewDevice || isNewCity || isNewState || isLocationUnavailable;
  const locationVerified = hasValidLocation
    ? !isNewDevice && !isNewCity && !isNewState
    : Boolean(storedDeviceLocationVerified && !isLocationUnavailable);

  let reason = null;
  if (matchingDevice?.isRevoked) {
    reason = "Device access was revoked. Security verification required.";
  } else if (isNewDevice) {
    reason = "Unrecognized device. Security verification required.";
  } else if (isNewCity) {
    reason = `New location detected (City: ${currentCity}). Security verification required.`;
  } else if (isNewState) {
    reason = `New location detected (State: ${currentState}). Security verification required.`;
  } else if (isLocationUnavailable) {
    reason = "Location could not be verified. Security verification required.";
  }

  return {
    status: requiresOtp ? "otp_required" : "allowed",
    reason,
    requiresOtp,
    isMissingDeviceId: false,
    isNewDevice,
    isNewCity,
    isNewState,
    isLocationUnavailable,
    otpVerified: isDeviceTrusted,
    locationVerified,
    locationAvailable: hasValidLocation,
    matchingDeviceId: matchingDevice?._id || null,
    deviceId,
    isNewGeneratedId,
    hashedDeviceId,
    deviceMetadata: {
      deviceName: ua.deviceName,
      browser: ua.browser,
      os: ua.os,
      ip: location.ip,
      city: currentCity,
      state: currentState,
      country: location.country,
    },
  };
};
