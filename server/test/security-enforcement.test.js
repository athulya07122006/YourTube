import { MongoMemoryServer } from "mongodb-memory-server";
import request from "supertest";
import assert from "assert";
import http from "node:http";
import crypto from "crypto";
import { io as ClientIO } from "socket.io-client";

process.env.NODE_ENV = "test";
process.env.RAZORPAY_KEY_ID = "rzp_test_sec_mock";
process.env.RAZORPAY_KEY_SECRET = "sec_mock_secret_123456";

import { app } from "../index.js";
import { connectDB, closeDB } from "../config/db.js";
import { initSocketServer, getIO, resolveSocketUserFromFirebaseClaims } from "../services/socketService.js";
import { getFirebaseAuth } from "../config/firebaseAdmin.js";
import User from "../Modals/Auth.js";
import TrustedDevice from "../Modals/TrustedDevice.js";
import OTPChallenge from "../Modals/OTPChallenge.js";
import Video from "../Modals/video.js";
import { hashOtp } from "../services/otpService.js";
import {
  clearGeoCache,
  getApproximateLocation,
  getClientIp,
  hashDeviceId,
  normalizeIp,
} from "../services/securityService.js";

async function connectSocketExpectReject(url, auth, extraHeaders = {}) {
  return new Promise((resolve, reject) => {
    const socket = ClientIO(url, {
      auth,
      extraHeaders,
      transports: ["websocket"],
      forceNew: true,
      reconnection: false,
    });

    const timer = setTimeout(() => {
      socket.disconnect();
      reject(new Error("Timed out waiting for socket rejection"));
    }, 5000);

    socket.on("connect", () => {
      clearTimeout(timer);
      socket.disconnect();
      reject(new Error("Expected Socket.IO connection to be rejected, but it connected"));
    });

    socket.on("connect_error", (err) => {
      clearTimeout(timer);
      socket.disconnect();
      resolve(err);
    });
  });
}

async function connectSocketExpectSuccess(url, auth, extraHeaders = {}) {
  return new Promise((resolve, reject) => {
    const socket = ClientIO(url, {
      auth,
      extraHeaders,
      transports: ["websocket"],
      forceNew: true,
      reconnection: false,
    });

    const timer = setTimeout(() => {
      socket.disconnect();
      reject(new Error("Timed out waiting for socket connection"));
    }, 5000);

    socket.on("connect", () => {
      clearTimeout(timer);
      resolve(socket);
    });

    socket.on("connect_error", (err) => {
      clearTimeout(timer);
      socket.disconnect();
      reject(err);
    });
  });
}

async function runSecurityEnforcementSuite() {
  console.log("=======================================================================");
  console.log("  YOURTUBE ADAPTIVE SECURITY, GEOLOCATION & BYPASS ENFORCEMENT TESTS   ");
  console.log("=======================================================================\n");

  const originalFetch = global.fetch;
  let mongod;
  let httpServer;
  let port;
  let user;
  let otherUser;

  try {
    mongod = await MongoMemoryServer.create();
    const uri = mongod.getUri();
    process.env.DB_URL = uri;
    await connectDB(uri);

    httpServer = http.createServer(app);
    initSocketServer(httpServer);
    await new Promise((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
    port = httpServer.address().port;
    const socketUrl = `http://127.0.0.1:${port}`;

    process.env.BREVO_API_KEY = "xkeysib-test-sec-key";
    process.env.BREVO_FROM_EMAIL = "security@yourtube.app";
    process.env.BREVO_FROM_NAME = "YourTube Security";

    const mockGeoIps = {
      "203.0.113.10": { city: "Kochi", region: "Kerala", country: "India" },
      "198.51.100.20": { city: "Mumbai", region: "Maharashtra", country: "India" },
      "198.51.100.30": { city: "Pune", region: "Maharashtra", country: "India" },
      "198.51.100.40": { city: "Kochi", region: "Tamil Nadu", country: "India" },
    };

    const installGeoAndBrevoFetch = (opts = {}) => {
      global.fetch = async (url) => {
        const strUrl = String(url);
        if (strUrl.startsWith("https://api.brevo.com/")) {
          return {
            ok: true,
            status: 201,
            json: async () => ({ messageId: "<sec-otp-msg@brevo>" }),
          };
        }
        if (opts.aliasCity) {
          return {
            ok: true,
            status: 200,
            headers: { get: () => "application/json" },
            json: async () => ({
              success: true,
              city: opts.aliasCity,
              region: opts.aliasState || "KL",
              country: "India",
            }),
          };
        }
        if (opts.geojsOnly) {
          if (strUrl.includes("get.geojs.io")) {
            return {
              ok: true,
              status: 200,
              headers: { get: () => "application/json" },
              json: async () => ({ city: "Kochi", region: "Kerala", country: "India" }),
            };
          }
          return {
            ok: false,
            status: 429,
            headers: { get: () => "application/json" },
            json: async () => ({ error: true, reason: "RateLimited" }),
          };
        }
        if (opts.failGeo) {
          return {
            ok: false,
            status: 500,
            headers: { get: () => "text/html" },
            json: async () => {
              throw new Error("invalid json");
            },
          };
        }
        if (opts.invalidGeo) {
          return {
            ok: true,
            status: 200,
            headers: { get: () => "application/json" },
            json: async () => ({ success: false, city: "Unknown", region: "" }),
          };
        }
        for (const [ip, geo] of Object.entries(mockGeoIps)) {
          if (strUrl.includes(ip)) {
            return {
              ok: true,
              status: 200,
              headers: { get: () => "application/json" },
              json: async () => ({ success: true, ...geo }),
            };
          }
        }
        return {
          ok: true,
          status: 200,
          headers: { get: () => "application/json" },
          json: async () => ({ success: false }),
        };
      };
    };

    installGeoAndBrevoFetch();

    user = await User.create({
      email: "sec.enforcer@example.com",
      name: "Security Enforcer",
      channelname: "SecChannel",
      phoneNumber: "+919876543210",
      firebaseUid: "firebase-uid-secret-123",
      plan: "gold",
      themePreference: "auto",
    });

    otherUser = await User.create({
      email: "other.viewer@example.com",
      name: "Other Viewer",
      channelname: "OtherChannel",
      phoneNumber: "+919111111111",
      plan: "free",
    });

    const userToken = `Bearer test-token-${user.email}`;
    const device1 = "sec-device-kochi-001";
    const device2 = "sec-device-new-002";

    // ------------------------------------------------------------------
    // 1. Missing device ID, skipped security check, direct API & Socket.IO block
    // ------------------------------------------------------------------
    console.log("👉 [1/8] Testing missing device ID, skipped security check & direct protected API blocks...");

    const noDeviceApi = await request(app)
      .get("/user/theme")
      .set("Authorization", userToken);
    assert.strictEqual(noDeviceApi.status, 403, "Missing x-device-id must return 403");
    assert.strictEqual(noDeviceApi.body.requiresOtp, true);

    const skippedCheckApi = await request(app)
      .get("/download/status")
      .set("Authorization", userToken)
      .set("x-device-id", device1);
    assert.strictEqual(skippedCheckApi.status, 403, "Skipping /login-security/check must return 403");
    assert.strictEqual(skippedCheckApi.body.requiresOtp, true);

    const unverifiedPaymentApi = await request(app)
      .post("/payment/create-order")
      .set("Authorization", userToken)
      .set("x-device-id", device1)
      .send({ planId: "silver" });
    assert.strictEqual(unverifiedPaymentApi.status, 403, "Direct protected payment endpoint must reject unverified device");

    const socketNoDeviceErr = await connectSocketExpectReject(socketUrl, {
      token: `test-token-${user.email}`,
    });
    assert(socketNoDeviceErr.message.includes("verification"), "Socket without deviceId must fail");

    const socketUnverifiedErr = await connectSocketExpectReject(socketUrl, {
      token: `test-token-${user.email}`,
      deviceId: device1,
    });
    assert(socketUnverifiedErr.message.includes("verification"), "Socket with unverified device must fail");

    console.log("   ✅ Missing device ID, skipped security check, protected APIs & unverified Socket.IO strictly blocked.\n");

    // ------------------------------------------------------------------
    // 2. Login from new device via server-side IP geolocation (Kochi, Kerala)
    // ------------------------------------------------------------------
    console.log("👉 [2/8] Testing new device login with server-side IP geolocation + OTP success/failure...");
    clearGeoCache();

    const checkNewDevice = await request(app)
      .post("/auth/login-security/check")
      .set("Authorization", userToken)
      .set("x-device-id", device1)
      .set("x-forwarded-for", "203.0.113.10")
      .send({});

    assert.strictEqual(checkNewDevice.status, 200);
    assert.strictEqual(checkNewDevice.body.status, "otp_required");
    assert.strictEqual(checkNewDevice.body.emailSent, true);
    assert.strictEqual(checkNewDevice.body.deliveryMethod, "email");
    assert.strictEqual(checkNewDevice.body.deviceMetadata.city, "Kochi");
    assert.strictEqual(checkNewDevice.body.deviceMetadata.state, "Kerala");

    // While OTP challenge is pending, protected API & Socket.IO are blocked
    const pendingApi = await request(app)
      .get("/user/devices")
      .set("Authorization", userToken)
      .set("x-device-id", device1)
      .set("x-forwarded-for", "203.0.113.10");
    assert.strictEqual(pendingApi.status, 403);

    // Wrong OTP fails with 400 and does NOT trust device
    const wrongOtp = await request(app)
      .post("/auth/otp/verify")
      .set("Authorization", userToken)
      .send({ challengeId: checkNewDevice.body.challengeId, otp: "000000" });
    assert.strictEqual(wrongOtp.status, 400);

    // Valid OTP verifies & trusts device1 in Kochi, Kerala
    const rightOtp = await request(app)
      .post("/auth/otp/verify")
      .set("Authorization", userToken)
      .send({ challengeId: checkNewDevice.body.challengeId, otp: checkNewDevice.body._testOtp });
    assert.strictEqual(rightOtp.status, 200);
    assert.strictEqual(rightOtp.body.success, true);

    console.log("   ✅ New device OTP verified cleanly.\n");

    // ------------------------------------------------------------------
    // 3. Previously trusted device and location allowed without OTP (HTTP + Socket.IO)
    // ------------------------------------------------------------------
    console.log("👉 [3/8] Testing recognized trusted device & location allowed (HTTP + Socket.IO)...");

    const allowedCheck = await request(app)
      .post("/auth/login-security/check")
      .set("Authorization", userToken)
      .set("x-device-id", device1)
      .set("x-forwarded-for", "203.0.113.10")
      .send({});
    assert.strictEqual(allowedCheck.status, 200);
    assert.strictEqual(allowedCheck.body.status, "allowed");

    const allowedApi = await request(app)
      .get("/user/theme")
      .set("Authorization", userToken)
      .set("x-device-id", device1)
      .set("x-forwarded-for", "203.0.113.10");
    assert.strictEqual(allowedApi.status, 200);

    const validSocket = await connectSocketExpectSuccess(
      socketUrl,
      { token: `test-token-${user.email}`, deviceId: device1 },
      { "x-forwarded-for": "203.0.113.10" }
    );
    validSocket.disconnect();

    console.log("   ✅ Trusted device & Kochi/Kerala location allowed for login, REST API, and Socket.IO.\n");

    // ------------------------------------------------------------------
    // 4. New city & new state detection (same trusted device!)
    // ------------------------------------------------------------------
    console.log("👉 [4/8] Testing new city & new state detection (including skipping /login-security/check)...");

    // Direct API access from Mumbai without calling /login-security/check -> 403!
    const directNewCityApi = await request(app)
      .get("/download/status")
      .set("Authorization", userToken)
      .set("x-device-id", device1)
      .set("x-forwarded-for", "198.51.100.20");
    assert.strictEqual(directNewCityApi.status, 403, "Direct protected API from new city must fail with 403");

    // Direct Socket.IO connection from Mumbai -> rejected!
    const socketNewCityErr = await connectSocketExpectReject(
      socketUrl,
      { token: `test-token-${user.email}`, deviceId: device1 },
      { "x-forwarded-for": "198.51.100.20" }
    );
    assert(socketNewCityErr.message.includes("Mumbai") || socketNewCityErr.message.includes("verification"));

    // Login check in Mumbai -> triggers OTP
    const checkMumbai = await request(app)
      .post("/auth/login-security/check")
      .set("Authorization", userToken)
      .set("x-device-id", device1)
      .set("x-forwarded-for", "198.51.100.20")
      .send({});
    assert.strictEqual(checkMumbai.status, 200);
    assert.strictEqual(checkMumbai.body.status, "otp_required");
    assert(checkMumbai.body.reason.includes("Mumbai"));

    const verifyMumbai = await request(app)
      .post("/auth/otp/verify")
      .set("Authorization", userToken)
      .send({ challengeId: checkMumbai.body.challengeId, otp: checkMumbai.body._testOtp });
    assert.strictEqual(verifyMumbai.status, 200);

    // Same state (Maharashtra), DIFFERENT city (Pune) -> triggers OTP
    const checkPune = await request(app)
      .post("/auth/login-security/check")
      .set("Authorization", userToken)
      .set("x-device-id", device1)
      .set("x-forwarded-for", "198.51.100.30")
      .send({});
    assert.strictEqual(checkPune.status, 200);
    assert.strictEqual(checkPune.body.status, "otp_required");
    assert(checkPune.body.reason.includes("Pune"));

    // Same city name ("Kochi"), DIFFERENT state ("Tamil Nadu") -> triggers OTP for new state
    await OTPChallenge.updateMany({ user: user._id }, { $set: { isUsed: true } });
    await TrustedDevice.updateOne(
      { user: user._id },
      { $set: { city: "Kochi", state: "Kerala", ip: "203.0.113.10" } }
    );
    const checkNewStateOnly = await request(app)
      .post("/auth/login-security/check")
      .set("Authorization", userToken)
      .set("x-device-id", device1)
      .set("x-forwarded-for", "198.51.100.40")
      .send({});
    assert.strictEqual(checkNewStateOnly.status, 200);
    assert.strictEqual(checkNewStateOnly.body.status, "otp_required");
    assert(checkNewStateOnly.body.reason.includes("Tamil Nadu"));

    console.log("   ✅ New city and new state detection enforced across login check, REST API, and Socket.IO.\n");

    // ------------------------------------------------------------------
    // 5. Expired OTP challenge must NEVER grant access
    // ------------------------------------------------------------------
    console.log("👉 [5/8] Testing expired OTP challenge remains blocked on verify, APIs, and Socket.IO...");

    const expiredChallengeId = "expired-challenge-block-test";
    await OTPChallenge.create({
      user: user._id,
      challengeId: expiredChallengeId,
      hashedOtp: hashOtp("654321"),
      deliveryMethod: "email",
      destination: user.email,
      isUsed: false,
      expiresAt: new Date(Date.now() - 60000), // already expired
      lastSentAt: new Date(Date.now() - 120000),
      deviceMetadata: {
        deviceId: device2,
        hashedDeviceId: (await import("../services/securityService.js")).hashDeviceId(device2),
        city: "Kochi",
        state: "Kerala",
        country: "India",
        ip: "203.0.113.10",
      },
    });

    const verifyExpired = await request(app)
      .post("/auth/otp/verify")
      .set("Authorization", userToken)
      .send({ challengeId: expiredChallengeId, otp: "654321" });
    assert.strictEqual(verifyExpired.status, 410);

    const apiAfterExpired = await request(app)
      .get("/download/status")
      .set("Authorization", userToken)
      .set("x-device-id", device2)
      .set("x-forwarded-for", "203.0.113.10");
    assert.strictEqual(apiAfterExpired.status, 403, "Expired OTP challenge must NEVER allow access");

    const socketAfterExpired = await connectSocketExpectReject(
      socketUrl,
      { token: `test-token-${user.email}`, deviceId: device2 },
      { "x-forwarded-for": "203.0.113.10" }
    );
    assert(socketAfterExpired.message.includes("OTP") || socketAfterExpired.message.includes("verification"));

    console.log("   ✅ Expired OTP challenge cleanly blocked on verify (410), REST API (403), and Socket.IO.\n");

    // ------------------------------------------------------------------
    // 6. Geolocation unavailable or invalid handling
    // ------------------------------------------------------------------
    console.log("👉 [6/8] Testing unavailable & invalid geolocation does NOT treat Unknown as trusted...");
    clearGeoCache();
    installGeoAndBrevoFetch({ failGeo: true });

    const checkGeoDown = await request(app)
      .post("/auth/login-security/check")
      .set("Authorization", userToken)
      .set("x-device-id", device1)
      .set("x-forwarded-for", "198.51.100.99")
      .send({});
    assert.strictEqual(checkGeoDown.status, 200);
    assert.strictEqual(checkGeoDown.body.status, "otp_required", "Failed GeoIP on public IP must require OTP");

    clearGeoCache();
    installGeoAndBrevoFetch({ invalidGeo: true });
    const checkGeoInvalid = await request(app)
      .post("/auth/login-security/check")
      .set("Authorization", userToken)
      .set("x-device-id", device1)
      .set("x-forwarded-for", "198.51.100.99")
      .send({});
    assert.strictEqual(checkGeoInvalid.status, 200);
    assert.strictEqual(checkGeoInvalid.body.status, "otp_required", "Invalid GeoIP payload must require OTP");

    // Even if a TrustedDevice previously had Unknown location, another IP with unavailable geo must trigger OTP
    await TrustedDevice.deleteMany({ user: user._id });
    await OTPChallenge.updateMany({ user: user._id }, { $set: { isUsed: true } });
    await TrustedDevice.create({
      user: user._id,
      hashedDeviceId: (await import("../services/securityService.js")).hashDeviceId(device1),
      ip: "198.51.100.98",
      city: "Unknown",
      state: "Unknown",
      country: "Unknown",
      isTrusted: true,
      isRevoked: false,
    });
    const checkUnknownToUnknownDifferentIp = await request(app)
      .post("/auth/login-security/check")
      .set("Authorization", userToken)
      .set("x-device-id", device1)
      .set("x-forwarded-for", "198.51.100.99")
      .send({});
    assert.strictEqual(checkUnknownToUnknownDifferentIp.status, 200);
    assert.strictEqual(
      checkUnknownToUnknownDifferentIp.body.status,
      "otp_required",
      "Unknown location must never match Unknown location across IPs"
    );

    console.log("   ✅ Unavailable and invalid geolocation handled safely without false location trust.\n");

    // ------------------------------------------------------------------
    // 7. Production rejection of test headers and test tokens
    // ------------------------------------------------------------------
    console.log("👉 [7/8] Testing production rejection of x-test-* headers and test-token-*...");
    const savedNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      clearGeoCache();
      installGeoAndBrevoFetch();

      // Spoofed x-test-city / x-test-state / x-client-city must be ignored in production
      const prodLoc = await getApproximateLocation({
        headers: {
          "x-test-city": "Kochi",
          "x-test-state": "Kerala",
          "x-client-city": "Chennai",
          "x-client-region": "Tamil Nadu",
          "x-forwarded-for": "198.51.100.20",
        },
      });
      assert.strictEqual(prodLoc.city, "Mumbai", "Production must ignore x-test-* and x-client-* and resolve IP geo");
      assert.strictEqual(prodLoc.state, "Maharashtra");

      // test-token-* rejected on HTTP verifyAuth in production (Firebase Admin rejects it as 401/500, never accepts test token)
      const prodHttpTestToken = await request(app)
        .get("/user/theme")
        .set("Authorization", `Bearer test-token-${user.email}`)
        .set("x-device-id", device1);
      assert(
        prodHttpTestToken.status === 401 || prodHttpTestToken.status === 500,
        `Production verifyAuth must reject test-token- (got ${prodHttpTestToken.status})`
      );
      assert.notStrictEqual(prodHttpTestToken.status, 200);

      // test-token-* rejected on Socket.IO in production
      const prodSocketErr = await connectSocketExpectReject(socketUrl, {
        token: `test-token-${user.email}`,
        deviceId: device1,
      });
      assert(prodSocketErr.message, "Production Socket.IO must reject test-token-");
    } finally {
      process.env.NODE_ENV = savedNodeEnv;
    }

    console.log("   ✅ Production strictly ignores test headers and rejects test-token- on HTTP & Socket.IO.\n");

    // ------------------------------------------------------------------
    // 8. Public profile data protection (no phoneNumber/firebaseUid/email leak)
    // ------------------------------------------------------------------
    console.log("👉 [8/8] Testing public user profile redaction (no phoneNumber/firebaseUid leak)...");

    const publicProfile = await request(app).get(`/user/${user._id}`);
    assert.strictEqual(publicProfile.status, 200);
    assert.strictEqual(publicProfile.body.channelname, "SecChannel");
    assert.strictEqual(publicProfile.body.phoneNumber, undefined, "Public /user/:id must never expose phoneNumber");
    assert.strictEqual(publicProfile.body.firebaseUid, undefined, "Public /user/:id must never expose firebaseUid");
    assert.strictEqual(publicProfile.body.email, undefined, "Unauthenticated /user/:id must never expose email");

    // Even authenticated login response must omit phoneNumber and firebaseUid
    const loginSanitized = await request(app)
      .post("/user/login")
      .set("Authorization", userToken)
      .send({});
    assert.strictEqual(loginSanitized.status, 200);
    assert.strictEqual(loginSanitized.body.result.phoneNumber, undefined, "/user/login must omit phoneNumber");
    assert.strictEqual(loginSanitized.body.result.firebaseUid, undefined, "/user/login must omit firebaseUid");

    console.log("   ✅ Public profile & login endpoints do not expose phoneNumber or private auth fields.\n");

    // ------------------------------------------------------------------
    // 9. Multi-device GeoIP-outage post-OTP continuity (no false 403 lockout)
    // ------------------------------------------------------------------
    console.log("👉 [9/10] Testing multi-device GeoIP-outage post-OTP continuity & strict IP/device scoping...");
    clearGeoCache();
    await TrustedDevice.deleteMany({ user: user._id });
    await OTPChallenge.updateMany({ user: user._id }, { $set: { isUsed: true } });

    const deviceB = "sec-device-b-known-location";
    const deviceA = "sec-device-a-outage-session";
    const deviceC = "sec-device-c-untrusted";

    // Device B is already trusted with known Kochi, Kerala location
    await TrustedDevice.create({
      user: user._id,
      hashedDeviceId: hashDeviceId(deviceB),
      ip: "203.0.113.10",
      city: "Kochi",
      state: "Kerala",
      country: "India",
      isTrusted: true,
      isRevoked: false,
      lastLoginAt: new Date(),
    });

    // GeoIP outage starts now
    installGeoAndBrevoFetch({ failGeo: true });

    // Untrusted Device A cannot bypass via GeoIP outage
    const unverifiedOutageApi = await request(app)
      .get("/download/status")
      .set("Authorization", userToken)
      .set("x-device-id", deviceA)
      .set("x-forwarded-for", "198.51.100.55");
    assert.strictEqual(unverifiedOutageApi.status, 403, "Untrusted device must be rejected during GeoIP outage");

    // Device A performs login security check -> OTP required
    const checkOutageA = await request(app)
      .post("/auth/login-security/check")
      .set("Authorization", userToken)
      .set("x-device-id", deviceA)
      .set("x-forwarded-for", "198.51.100.55")
      .send({});
    assert.strictEqual(checkOutageA.status, 200);
    assert.strictEqual(checkOutageA.body.status, "otp_required");

    // User solves Email OTP for Device A while GeoIP is unavailable
    const verifyOutageA = await request(app)
      .post("/auth/otp/verify")
      .set("Authorization", userToken)
      .set("x-device-id", deviceA)
      .set("x-forwarded-for", "198.51.100.55")
      .send({ challengeId: checkOutageA.body.challengeId, otp: checkOutageA.body._testOtp });
    assert.strictEqual(verifyOutageA.status, 200);
    assert.strictEqual(verifyOutageA.body.success, true);

    // Immediately after OTP verification, Device A must NOT get 403 despite Device B having Kochi/Kerala
    const themeAfterOutageOtp = await request(app)
      .get("/user/theme")
      .set("Authorization", userToken)
      .set("x-device-id", deviceA)
      .set("x-forwarded-for", "198.51.100.55");
    assert.strictEqual(
      themeAfterOutageOtp.status,
      200,
      "Verified Device A on same IP must not get 403 immediately after OTP during GeoIP outage"
    );

    const downloadsAfterOutageOtp = await request(app)
      .get("/download/status")
      .set("Authorization", userToken)
      .set("x-device-id", deviceA)
      .set("x-forwarded-for", "198.51.100.55");
    assert.strictEqual(downloadsAfterOutageOtp.status, 200);

    const outageSocket = await connectSocketExpectSuccess(
      socketUrl,
      { token: `test-token-${user.email}`, deviceId: deviceA },
      { "x-forwarded-for": "198.51.100.55" }
    );
    outageSocket.disconnect();

    // Same Device A from a DIFFERENT public IP during GeoIP outage must STILL be blocked (403)
    const differentIpDuringOutage = await request(app)
      .get("/download/status")
      .set("Authorization", userToken)
      .set("x-device-id", deviceA)
      .set("x-forwarded-for", "198.51.100.77");
    assert.strictEqual(differentIpDuringOutage.status, 403, "Different IP during GeoIP outage must still require OTP");

    // Different untrusted Device C on the same IP during GeoIP outage must STILL be blocked (403)
    const untrustedSameIpOutage = await request(app)
      .get("/download/status")
      .set("Authorization", userToken)
      .set("x-device-id", deviceC)
      .set("x-forwarded-for", "198.51.100.55");
    assert.strictEqual(untrustedSameIpOutage.status, 403, "Untrusted Device C on same IP must remain blocked");

    console.log("   ✅ Multi-device GeoIP-outage session continuity verified without weakening security.\n");

    // ------------------------------------------------------------------
    // 10. Render client IP resolution & anti-spoofing verification
    // ------------------------------------------------------------------
    console.log("👉 [10/10] Testing client IP normalization, Express req.ip priority & X-Forwarded-For spoofing defense...");

    assert.strictEqual(normalizeIp("::ffff:203.0.113.10"), "203.0.113.10");
    assert.strictEqual(normalizeIp("::1"), "127.0.0.1");
    assert.strictEqual(normalizeIp("2001:4860:4860::8888"), "2001:4860:4860::8888");

    // Express trusted req.ip must override spoofed client headers
    assert.strictEqual(
      getClientIp({
        ip: "::ffff:203.0.113.10",
        headers: {
          "x-forwarded-for": "8.8.8.8, 203.0.113.10",
          "cf-connecting-ip": "8.8.8.8",
        },
        socket: { remoteAddress: "::ffff:10.0.0.2" },
      }),
      "203.0.113.10"
    );

    // Non-Express proxied fallback must take rightmost XFF entry, ignoring client-spoofed leftmost IP
    assert.strictEqual(
      getClientIp({
        headers: { "x-forwarded-for": "8.8.8.8, 198.51.100.20" },
        socket: { remoteAddress: "127.0.0.1" },
      }),
      "198.51.100.20"
    );

    // Non-proxied direct public socket must ignore spoofed XFF header
    assert.strictEqual(
      getClientIp({
        headers: { "x-forwarded-for": "203.0.113.10" },
        socket: { remoteAddress: "198.51.100.5" },
      }),
      "198.51.100.5"
    );

    // End-to-end Express trust proxy=1: spoofed leftmost XFF ignored in favor of rightmost proxy-appended IP
    clearGeoCache();
    installGeoAndBrevoFetch();
    const spoofedXffCheck = await request(app)
      .post("/auth/login-security/check")
      .set("Authorization", userToken)
      .set("x-device-id", deviceC)
      .set("x-forwarded-for", "8.8.8.8, 203.0.113.10")
      .send({});
    assert.strictEqual(spoofedXffCheck.status, 200);
    assert.strictEqual(spoofedXffCheck.body.deviceMetadata.ip, "203.0.113.10");
    assert.strictEqual(spoofedXffCheck.body.deviceMetadata.city, "Kochi");
    assert.strictEqual(spoofedXffCheck.body.deviceMetadata.state, "Kerala");

    console.log("   ✅ Render client IP resolution & XFF spoofing protection verified.\n");

    // ------------------------------------------------------------------
    // 11. Socket.IO email-first resolution & stale/colliding UID defense
    // ------------------------------------------------------------------
    console.log("👉 [11/11] Testing Socket.IO email-first user resolution under stale/colliding Firebase UID...");

    const staleCollisionUser = await User.create({
      email: "stale.collision@example.com",
      name: "Stale Collision User",
      channelname: "StaleChannel",
      firebaseUid: "colliding-firebase-uid-999",
    });

    const realMigratedUser = await User.create({
      email: "real.migrated@example.com",
      name: "Real Migrated User",
      channelname: "RealChannel",
      firebaseUid: "old-project-uid-111",
    });

    const staleOnlyDevice = "socket-stale-only-device-01";
    const realOwnerDevice = "socket-real-owner-device-02";

    await TrustedDevice.create({
      user: staleCollisionUser._id,
      hashedDeviceId: hashDeviceId(staleOnlyDevice),
      ip: "203.0.113.10",
      city: "Kochi",
      state: "Kerala",
      country: "India",
      isTrusted: true,
      isRevoked: false,
      lastLoginAt: new Date(),
    });

    await TrustedDevice.create({
      user: realMigratedUser._id,
      hashedDeviceId: hashDeviceId(realOwnerDevice),
      ip: "203.0.113.10",
      city: "Kochi",
      state: "Kerala",
      country: "India",
      isTrusted: true,
      isRevoked: false,
      lastLoginAt: new Date(),
    });

    // Helper resolution check: verified email must win even when another record holds the UID
    const resolvedColliding = await resolveSocketUserFromFirebaseClaims({
      uid: "colliding-firebase-uid-999",
      email: "Real.Migrated@Example.com",
    });
    assert.strictEqual(
      resolvedColliding._id.toString(),
      realMigratedUser._id.toString(),
      "Verified email must select realMigratedUser despite colliding firebaseUid"
    );
    assert.strictEqual(
      resolvedColliding.firebaseUid,
      "old-project-uid-111",
      "Colliding UID held by another user must not be stolen"
    );

    // Non-colliding migrated UID updates cleanly when matched by email
    const resolvedMigrated = await resolveSocketUserFromFirebaseClaims({
      uid: "new-project-uid-777",
      email: "real.migrated@example.com",
    });
    assert.strictEqual(resolvedMigrated._id.toString(), realMigratedUser._id.toString());
    assert.strictEqual(resolvedMigrated.firebaseUid, "new-project-uid-777");

    // End-to-end Socket.IO handshake verification via Firebase token verification path
    const firebaseAuth = getFirebaseAuth();
    assert(firebaseAuth, "Firebase Admin auth instance must exist");
    const originalVerifyIdToken = firebaseAuth.verifyIdToken.bind(firebaseAuth);
    firebaseAuth.verifyIdToken = async (tok) => {
      if (tok === "mock-jwt-colliding-uid-real-email") {
        return {
          uid: "colliding-firebase-uid-999",
          email: "real.migrated@example.com",
          name: "Real Migrated User",
        };
      }
      return originalVerifyIdToken(tok);
    };

    try {
      // Attempt using staleCollisionUser's trusted device with realMigratedUser's Firebase token -> MUST REJECT (403/trust failure)
      const rejectedWrongUserDevice = await connectSocketExpectReject(
        socketUrl,
        { token: "mock-jwt-colliding-uid-real-email", deviceId: staleOnlyDevice },
        { "x-forwarded-for": "203.0.113.10" }
      );
      assert(
        rejectedWrongUserDevice.message.includes("verification"),
        "Colliding UID must NOT let real.migrated inherit staleCollisionUser's trusted device"
      );

      // Connect using realMigratedUser's own trusted device -> MUST CONNECT as realMigratedUser
      const verifiedMigratedSocket = await connectSocketExpectSuccess(
        socketUrl,
        { token: "mock-jwt-colliding-uid-real-email", deviceId: realOwnerDevice },
        { "x-forwarded-for": "203.0.113.10" }
      );
      const liveIoSocket = getIO()?.sockets?.sockets?.get(verifiedMigratedSocket.id);
      assert.strictEqual(
        liveIoSocket?.user?.email,
        "real.migrated@example.com",
        "Connected socket must attach verified email account"
      );
      verifiedMigratedSocket.disconnect();
    } finally {
      firebaseAuth.verifyIdToken = originalVerifyIdToken;
    }

    console.log("   ✅ Socket.IO email-first resolution & stale/colliding UID isolation verified.\n");

    // ------------------------------------------------------------------
    // 12. Global Location-Verification Persistence Across Outages,
    //     Subscriptions, Razorpay & Watch Party (+ Fallback Providers)
    // ------------------------------------------------------------------
    console.log("👉 [12/12] Testing verified location continuity across GeoIP outages, Subscriptions, Razorpay & Watch Party...");

    clearGeoCache();
    installGeoAndBrevoFetch();
    await TrustedDevice.deleteMany({ user: user._id });
    await OTPChallenge.updateMany({ user: user._id }, { $set: { isUsed: true } });

    const verifiedDeviceId = "verified-location-device-prod-01";

    // 1. Fresh sign-in from Kochi, Kerala -> OTP required -> Verify OTP
    const initialCheck = await request(app)
      .post("/auth/login-security/check")
      .set("Authorization", userToken)
      .set("x-device-id", verifiedDeviceId)
      .set("x-forwarded-for", "203.0.113.10")
      .send({});
    assert.strictEqual(initialCheck.status, 200);
    assert.strictEqual(initialCheck.body.status, "otp_required");

    const initialVerify = await request(app)
      .post("/auth/otp/verify")
      .set("Authorization", userToken)
      .set("x-device-id", verifiedDeviceId)
      .send({ challengeId: initialCheck.body.challengeId, otp: initialCheck.body._testOtp });
    assert.strictEqual(initialVerify.status, 200);
    assert.strictEqual(initialVerify.body.otpVerified, true);
    assert.strictEqual(initialVerify.body.locationVerified, true);
    assert.strictEqual(initialVerify.body.user.locationVerified, true);

    const savedVerifiedDev = await TrustedDevice.findOne({
      user: user._id,
      hashedDeviceId: hashDeviceId(verifiedDeviceId),
    });
    assert.strictEqual(savedVerifiedDev.otpVerified, true);
    assert.strictEqual(savedVerifiedDev.locationVerified, true);

    // 2. Simulate Render shared-IP GeoIP outage (all external GeoIP providers fail after OTP)
    clearGeoCache();
    installGeoAndBrevoFetch({ failGeo: true });

    // Page refresh (/auth/login-security/check) must stay allowed on same verified device & IP
    const refreshCheckDuringOutage = await request(app)
      .post("/auth/login-security/check")
      .set("Authorization", userToken)
      .set("x-device-id", verifiedDeviceId)
      .set("x-forwarded-for", "203.0.113.10")
      .send({});
    assert.strictEqual(refreshCheckDuringOutage.status, 200);
    assert.strictEqual(
      refreshCheckDuringOutage.body.status,
      "allowed",
      "Verified device on same IP must not ask for repeated OTP during transient GeoIP outage"
    );
    assert.strictEqual(refreshCheckDuringOutage.body.otpVerified, true);
    assert.strictEqual(refreshCheckDuringOutage.body.locationVerified, true);

    // Subscription eligibility check
    const subDuringOutage = await request(app)
      .get("/subscription/me")
      .set("Authorization", userToken)
      .set("x-device-id", verifiedDeviceId)
      .set("x-forwarded-for", "203.0.113.10");
    assert.strictEqual(subDuringOutage.status, 200, "Subscription status must load during GeoIP outage");

    // Higher-tier Razorpay order creation & test-mode payment verification
    const goldOrderDuringOutage = await request(app)
      .post("/payment/create-order")
      .set("Authorization", userToken)
      .set("x-device-id", verifiedDeviceId)
      .set("x-forwarded-for", "203.0.113.10")
      .send({ planId: "gold" });
    assert.strictEqual(
      goldOrderDuringOutage.status,
      200,
      "Higher-tier Razorpay order creation must succeed for verified user during GeoIP outage"
    );
    assert(goldOrderDuringOutage.body.orderId);

    const razorpayPaymentId = "pay_location_continuity_gold_001";
    const validSignature = crypto
      .createHmac("sha256", process.env.RAZORPAY_KEY_SECRET)
      .update(`${goldOrderDuringOutage.body.orderId}|${razorpayPaymentId}`)
      .digest("hex");

    const verifyGoldPayment = await request(app)
      .post("/payment/verify")
      .set("Authorization", userToken)
      .set("x-device-id", verifiedDeviceId)
      .set("x-forwarded-for", "203.0.113.10")
      .send({
        razorpay_order_id: goldOrderDuringOutage.body.orderId,
        razorpay_payment_id: razorpayPaymentId,
        razorpay_signature: validSignature,
      });
    assert.strictEqual(verifyGoldPayment.status, 200, "Razorpay verification must succeed cleanly");
    assert.strictEqual(verifyGoldPayment.body.success, true);

    const upgradedUser = await User.findById(user._id);
    assert.strictEqual(upgradedUser.plan, "gold", "User plan must upgrade to gold only after payment verification");

    // Watch Party creation, lookup, joining & Socket.IO during outage
    const testPartyVideo = await Video.create({
      videotitle: "Outage Continuity Watch Party Video",
      filename: "outage-party.mp4",
      filetype: "video/mp4",
      filepath: "uploads/outage-party.mp4",
      filesize: "10MB",
      videochanel: "SecChannel",
      uploader: user._id,
    });

    const createPartyRes = await request(app)
      .post("/watch-party/create")
      .set("Authorization", userToken)
      .set("x-device-id", verifiedDeviceId)
      .set("x-forwarded-for", "203.0.113.10")
      .send({ videoId: testPartyVideo._id.toString() });
    assert.strictEqual(createPartyRes.status, 201, "Watch Party creation must succeed for verified user");
    const createdPartyId = createPartyRes.body.party.partyId;

    const getPartyRes = await request(app)
      .get(`/watch-party/${createdPartyId}`)
      .set("Authorization", userToken)
      .set("x-device-id", verifiedDeviceId)
      .set("x-forwarded-for", "203.0.113.10");
    assert.strictEqual(getPartyRes.status, 200, "Watch Party retrieval must succeed");

    const joinPartyRes = await request(app)
      .post("/watch-party/join")
      .set("Authorization", userToken)
      .set("x-device-id", verifiedDeviceId)
      .set("x-forwarded-for", "203.0.113.10")
      .send({ partyId: createdPartyId });
    assert.strictEqual(joinPartyRes.status, 200, "Watch Party join must succeed for verified user during outage");

    // Socket.IO Watch Party connection during GeoIP outage with verified device
    const partySocket = await connectSocketExpectSuccess(
      socketUrl,
      { token: `test-token-${user.email}`, deviceId: verifiedDeviceId },
      { "x-forwarded-for": "203.0.113.10" }
    );
    partySocket.disconnect();

    // Authoritative /auth/verification-status on refresh during outage
    const verStatusOutage = await request(app)
      .get("/auth/verification-status")
      .set("Authorization", userToken)
      .set("x-device-id", verifiedDeviceId)
      .set("x-forwarded-for", "203.0.113.10");
    assert.strictEqual(verStatusOutage.status, 200);
    assert.strictEqual(verStatusOutage.body.authenticated, true);
    assert.strictEqual(verStatusOutage.body.deviceTrusted, true);
    assert.strictEqual(verStatusOutage.body.otpVerified, true);
    assert.strictEqual(verStatusOutage.body.locationVerified, true);

    // Active session mid-outage dual-stack/mobile IP rotation remains allowed for verified device,
    // while a fresh login check from a different public IP during outage still requires OTP!
    const midSessionShiftRes = await request(app)
      .get(`/watch-party/${createdPartyId}`)
      .set("Authorization", userToken)
      .set("x-device-id", verifiedDeviceId)
      .set("x-forwarded-for", "203.0.113.150");
    assert.strictEqual(
      midSessionShiftRes.status,
      200,
      "Active verified session must survive transient GeoIP outage even on ISP IP rotation"
    );

    const freshLoginChangedIpOutage = await request(app)
      .post("/auth/login-security/check")
      .set("Authorization", userToken)
      .set("x-device-id", verifiedDeviceId)
      .set("x-forwarded-for", "203.0.113.150")
      .send({});
    assert.strictEqual(
      freshLoginChangedIpOutage.status,
      200
    );
    assert.strictEqual(
      freshLoginChangedIpOutage.body.status,
      "otp_required",
      "Fresh login from changed public IP during GeoIP outage must still require verification"
    );
    await OTPChallenge.updateMany({ user: user._id }, { $set: { isUsed: true } });

    // Cross-provider GeoIP alias normalization: Cochin / KL matches verified Kochi / Kerala
    clearGeoCache();
    installGeoAndBrevoFetch({ aliasCity: "Cochin", aliasState: "KL" });
    const aliasCheckRes = await request(app)
      .get(`/watch-party/${createdPartyId}`)
      .set("Authorization", userToken)
      .set("x-device-id", verifiedDeviceId)
      .set("x-forwarded-for", "203.0.113.99");
    assert.strictEqual(
      aliasCheckRes.status,
      200,
      "GeoIP city/state aliases (Cochin/KL vs Kochi/Kerala) must not false-trigger location failure"
    );

    // Outage-verified device backfills real city/state once GeoIP recovers on same device+IP
    clearGeoCache();
    installGeoAndBrevoFetch({ failGeo: true });
    const outageRecoverDevice = "outage-backfill-device-01";
    await TrustedDevice.deleteMany({ user: user._id });
    const checkInitialOutage = await request(app)
      .post("/auth/login-security/check")
      .set("Authorization", userToken)
      .set("x-device-id", outageRecoverDevice)
      .set("x-forwarded-for", "203.0.113.10")
      .send({});
    const verifyInitialOutage = await request(app)
      .post("/auth/otp/verify")
      .set("Authorization", userToken)
      .set("x-device-id", outageRecoverDevice)
      .send({ challengeId: checkInitialOutage.body.challengeId, otp: checkInitialOutage.body._testOtp });
    assert.strictEqual(verifyInitialOutage.body.otpVerified, true);
    assert.strictEqual(verifyInitialOutage.body.locationVerified, false);

    clearGeoCache();
    installGeoAndBrevoFetch(); // GeoIP returns Kochi, Kerala for 203.0.113.10
    const backfillPartyRes = await request(app)
      .post("/watch-party/create")
      .set("Authorization", userToken)
      .set("x-device-id", outageRecoverDevice)
      .set("x-forwarded-for", "203.0.113.10")
      .send({ videoId: testPartyVideo._id.toString() });
    assert.strictEqual(
      backfillPartyRes.status,
      201,
      "Recovering GeoIP on same trusted outage device+IP must backfill locationVerified without false re-prompt"
    );
    const backfilledDev = await TrustedDevice.findOne({
      user: user._id,
      hashedDeviceId: hashDeviceId(outageRecoverDevice),
    });
    assert.strictEqual(backfilledDev.locationVerified, true);
    assert.strictEqual(backfilledDev.city, "Kochi");

    // Restore verifiedDeviceId Kochi/Kerala record for downstream checks
    await TrustedDevice.create({
      user: user._id,
      hashedDeviceId: hashDeviceId(verifiedDeviceId),
      ip: "203.0.113.10",
      city: "Kochi",
      state: "Kerala",
      country: "India",
      otpVerified: true,
      locationVerified: true,
      isTrusted: true,
      isRevoked: false,
      lastLoginAt: new Date(),
    });

    // Core video/comment/like/history endpoints remain functional
    const commentRes = await request(app)
      .post("/comment/postcomment")
      .set("Authorization", userToken)
      .set("x-device-id", verifiedDeviceId)
      .set("x-forwarded-for", "203.0.113.10")
      .send({
        videoid: testPartyVideo._id.toString(),
        commentbody: "Great stream quality!",
      });
    assert.strictEqual(commentRes.status, 200, "Commenting must work for verified user");

    // 3. Test 3rd GeoIP provider fallback (geojs.io) when ipwho.is & ipapi.co rate-limit on new same-city IP
    clearGeoCache();
    installGeoAndBrevoFetch({ geojsOnly: true });
    const geojsSameCityCheck = await request(app)
      .post("/auth/login-security/check")
      .set("Authorization", userToken)
      .set("x-device-id", verifiedDeviceId)
      .set("x-forwarded-for", "203.0.113.88")
      .send({});
    assert.strictEqual(geojsSameCityCheck.status, 200);
    assert.strictEqual(
      geojsSameCityCheck.body.status,
      "allowed",
      "geojs.io fallback must resolve same-city IP cleanly when ipwho.is and ipapi.co are rate-limited"
    );

    const refreshedDevRecord = await TrustedDevice.findOne({
      user: user._id,
      hashedDeviceId: hashDeviceId(verifiedDeviceId),
    });
    assert.strictEqual(refreshedDevRecord.ip, "203.0.113.88", "Allowed check must keep verified IP fresh");

    // 4. Genuine security boundaries remain intact: unverified device OR genuinely new city still blocked
    clearGeoCache();
    installGeoAndBrevoFetch();
    const unverifiedDeviceAttempt = await request(app)
      .post("/payment/create-order")
      .set("Authorization", userToken)
      .set("x-device-id", "unverified-random-device-xyz")
      .set("x-forwarded-for", "203.0.113.10")
      .send({ planId: "silver" });
    assert.strictEqual(unverifiedDeviceAttempt.status, 403, "Unverified device must still be blocked from payment");
    assert.strictEqual(unverifiedDeviceAttempt.body.requiresOtp, true);

    const newCityAttempt = await request(app)
      .post("/watch-party/create")
      .set("Authorization", userToken)
      .set("x-device-id", verifiedDeviceId)
      .set("x-forwarded-for", "198.51.100.20") // Mumbai, Maharashtra
      .send({ videoId: testPartyVideo._id.toString() });
    assert.strictEqual(newCityAttempt.status, 403, "Genuinely new city must still require OTP verification");
    assert.strictEqual(newCityAttempt.body.requiresOtp, true);

    console.log("   ✅ Verified location persistence, GeoIP fallback, Subscriptions, Razorpay & Watch Party verified.\n");

    console.log("=======================================================================");
    console.log(" 🎉 ALL 12 SECURITY ENFORCEMENT & GEOLOCATION SUITES PASSED 100%!      ");
    console.log("=======================================================================");
  } finally {
    global.fetch = originalFetch;
    clearGeoCache();
    if (httpServer) {
      await new Promise((resolve) => httpServer.close(resolve));
    }
    await closeDB();
    if (mongod) {
      await mongod.stop();
    }
  }
}

runSecurityEnforcementSuite().catch((err) => {
  console.error("❌ Security Enforcement Test Suite Failed:", err);
  process.exit(1);
});
