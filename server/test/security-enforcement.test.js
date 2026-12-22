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
  console.log("  YOURTUBE DEVICE SECURITY, ZERO-LOCATION & WATCH PARTY TESTS          ");
  console.log("=======================================================================\n");

  const originalFetch = global.fetch;
  let mongod;
  let httpServer;
  let port;
  let user;
  let otherUser;
  const externalFetchUrls = [];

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

    global.fetch = async (url) => {
      const strUrl = String(url);
      externalFetchUrls.push(strUrl);
      if (strUrl.startsWith("https://api.brevo.com/")) {
        return {
          ok: true,
          status: 201,
          json: async () => ({ messageId: "<sec-otp-msg@brevo>" }),
        };
      }
      throw new Error(`Unexpected non-Brevo external fetch call: ${strUrl}`);
    };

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
    const otherToken = `Bearer test-token-${otherUser.email}`;
    const device1 = "sec-device-trusted-001";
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
    // 2. Login from new device triggers Email OTP (zero GeoIP calls)
    // ------------------------------------------------------------------
    console.log("👉 [2/8] Testing new device login OTP verification without any location lookup...");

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
    assert.strictEqual(checkNewDevice.body.deviceMetadata.city, undefined);
    assert.strictEqual(checkNewDevice.body.deviceMetadata.state, undefined);

    // While OTP challenge is pending, protected API is blocked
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

    // Valid OTP verifies & trusts device1
    const rightOtp = await request(app)
      .post("/auth/otp/verify")
      .set("Authorization", userToken)
      .send({ challengeId: checkNewDevice.body.challengeId, otp: checkNewDevice.body._testOtp });
    assert.strictEqual(rightOtp.status, 200);
    assert.strictEqual(rightOtp.body.success, true);
    assert.strictEqual(rightOtp.body.otpVerified, true);
    assert.strictEqual(rightOtp.body.locationVerified, undefined);
    assert.strictEqual(rightOtp.body.user.locationVerified, undefined);

    console.log("   ✅ New device OTP verified cleanly without location fields.\n");

    // ------------------------------------------------------------------
    // 3. Trusted device allowed across different IPs and cities/proxy headers
    // ------------------------------------------------------------------
    console.log("👉 [3/8] Testing trusted device allowed across arbitrary IPs and city headers...");

    for (const [ip, proxyCity, proxyRegion] of [
      ["203.0.113.10", "Kochi", "Kerala"],
      ["198.51.100.20", "Mumbai", "Maharashtra"],
      ["198.51.100.30", "Pune", "Maharashtra"],
      ["203.0.113.99", "Unknown", "Unknown"],
    ]) {
      const checkRes = await request(app)
        .post("/auth/login-security/check")
        .set("Authorization", userToken)
        .set("x-device-id", device1)
        .set("x-forwarded-for", ip)
        .set("x-vercel-ip-city", proxyCity)
        .set("x-vercel-ip-country-region", proxyRegion)
        .send({});
      assert.strictEqual(checkRes.status, 200);
      assert.strictEqual(checkRes.body.status, "allowed", `Trusted device must be allowed from IP ${ip}`);
      assert.strictEqual(checkRes.body.otpVerified, true);
      assert.strictEqual(checkRes.body.locationVerified, undefined);
    }

    const themeAllowed = await request(app)
      .get("/user/theme")
      .set("Authorization", userToken)
      .set("x-device-id", device1)
      .set("x-forwarded-for", "198.51.100.20");
    assert.strictEqual(themeAllowed.status, 200);

    const trustedSocket = await connectSocketExpectSuccess(
      socketUrl,
      { token: `test-token-${user.email}`, deviceId: device1 },
      { "x-forwarded-for": "198.51.100.20" }
    );
    trustedSocket.disconnect();

    console.log("   ✅ Trusted device allowed from any IP/city without OTP re-prompts or location checks.\n");

    // ------------------------------------------------------------------
    // 4. Expired OTP challenge must NEVER grant access
    // ------------------------------------------------------------------
    console.log("👉 [4/8] Testing expired OTP challenge remains blocked on verify, APIs, and Socket.IO...");

    const expiredChallengeId = "expired-challenge-block-test";
    await OTPChallenge.create({
      user: user._id,
      challengeId: expiredChallengeId,
      hashedOtp: hashOtp("654321"),
      deliveryMethod: "email",
      destination: user.email,
      isUsed: false,
      expiresAt: new Date(Date.now() - 60000),
      lastSentAt: new Date(Date.now() - 120000),
      deviceMetadata: {
        deviceId: device2,
        hashedDeviceId: hashDeviceId(device2),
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
    // 5. Production rejection of test tokens & public profile privacy
    // ------------------------------------------------------------------
    console.log("👉 [5/8] Testing production rejection of test-token-* & public profile redaction...");
    const savedNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      const prodHttpTestToken = await request(app)
        .get("/user/theme")
        .set("Authorization", `Bearer test-token-${user.email}`)
        .set("x-device-id", device1);
      assert(
        prodHttpTestToken.status === 401 || prodHttpTestToken.status === 500,
        `Production verifyAuth must reject test-token- (got ${prodHttpTestToken.status})`
      );
      assert.notStrictEqual(prodHttpTestToken.status, 200);

      const prodSocketErr = await connectSocketExpectReject(socketUrl, {
        token: `test-token-${user.email}`,
        deviceId: device1,
      });
      assert(prodSocketErr.message, "Production Socket.IO must reject test-token-");
    } finally {
      process.env.NODE_ENV = savedNodeEnv;
    }

    const publicProfile = await request(app).get(`/user/${user._id}`);
    assert.strictEqual(publicProfile.status, 200);
    assert.strictEqual(publicProfile.body.channelname, "SecChannel");
    assert.strictEqual(publicProfile.body.phoneNumber, undefined);
    assert.strictEqual(publicProfile.body.firebaseUid, undefined);
    assert.strictEqual(publicProfile.body.email, undefined);

    const loginSanitized = await request(app)
      .post("/user/login")
      .set("Authorization", userToken)
      .send({});
    assert.strictEqual(loginSanitized.status, 200);
    assert.strictEqual(loginSanitized.body.result.phoneNumber, undefined);
    assert.strictEqual(loginSanitized.body.result.firebaseUid, undefined);

    console.log("   ✅ Production token enforcement & profile redaction verified.\n");

    // ------------------------------------------------------------------
    // 6. Client IP normalization, Express req.ip priority & XFF spoofing defense
    // ------------------------------------------------------------------
    console.log("👉 [6/8] Testing client IP normalization, Express req.ip priority & XFF spoofing defense...");

    assert.strictEqual(normalizeIp("::ffff:203.0.113.10"), "203.0.113.10");
    assert.strictEqual(normalizeIp("::1"), "127.0.0.1");
    assert.strictEqual(normalizeIp("2001:4860:4860::8888"), "2001:4860:4860::8888");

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

    assert.strictEqual(
      getClientIp({
        headers: { "x-forwarded-for": "8.8.8.8, 198.51.100.20" },
        socket: { remoteAddress: "127.0.0.1" },
      }),
      "198.51.100.20"
    );

    assert.strictEqual(
      getClientIp({
        headers: { "x-forwarded-for": "203.0.113.10" },
        socket: { remoteAddress: "198.51.100.5" },
      }),
      "198.51.100.5"
    );

    const deviceSpoofCheck = "sec-device-ip-check-003";
    const spoofedXffCheck = await request(app)
      .post("/auth/login-security/check")
      .set("Authorization", userToken)
      .set("x-device-id", deviceSpoofCheck)
      .set("x-forwarded-for", "8.8.8.8, 203.0.113.10")
      .send({});
    assert.strictEqual(spoofedXffCheck.status, 200);
    assert.strictEqual(spoofedXffCheck.body.deviceMetadata.ip, "203.0.113.10");

    console.log("   ✅ Render client IP resolution & XFF spoofing protection verified.\n");

    // ------------------------------------------------------------------
    // 7. Socket.IO email-first resolution & stale/colliding UID defense
    // ------------------------------------------------------------------
    console.log("👉 [7/8] Testing Socket.IO email-first user resolution under stale/colliding Firebase UID...");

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
      isTrusted: true,
      isRevoked: false,
      lastLoginAt: new Date(),
    });

    await TrustedDevice.create({
      user: realMigratedUser._id,
      hashedDeviceId: hashDeviceId(realOwnerDevice),
      ip: "203.0.113.10",
      isTrusted: true,
      isRevoked: false,
      lastLoginAt: new Date(),
    });

    const resolvedColliding = await resolveSocketUserFromFirebaseClaims({
      uid: "colliding-firebase-uid-999",
      email: "Real.Migrated@Example.com",
    });
    assert.strictEqual(resolvedColliding._id.toString(), realMigratedUser._id.toString());
    assert.strictEqual(resolvedColliding.firebaseUid, "old-project-uid-111");

    const resolvedMigrated = await resolveSocketUserFromFirebaseClaims({
      uid: "new-project-uid-777",
      email: "real.migrated@example.com",
    });
    assert.strictEqual(resolvedMigrated._id.toString(), realMigratedUser._id.toString());
    assert.strictEqual(resolvedMigrated.firebaseUid, "new-project-uid-777");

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
      const rejectedWrongUserDevice = await connectSocketExpectReject(
        socketUrl,
        { token: "mock-jwt-colliding-uid-real-email", deviceId: staleOnlyDevice },
        { "x-forwarded-for": "203.0.113.10" }
      );
      assert(rejectedWrongUserDevice.message.includes("verification"));

      const verifiedMigratedSocket = await connectSocketExpectSuccess(
        socketUrl,
        { token: "mock-jwt-colliding-uid-real-email", deviceId: realOwnerDevice },
        { "x-forwarded-for": "203.0.113.10" }
      );
      const liveIoSocket = getIO()?.sockets?.sockets?.get(verifiedMigratedSocket.id);
      assert.strictEqual(liveIoSocket?.user?.email, "real.migrated@example.com");
      verifiedMigratedSocket.disconnect();
    } finally {
      firebaseAuth.verifyIdToken = originalVerifyIdToken;
    }

    console.log("   ✅ Socket.IO email-first resolution & stale/colliding UID isolation verified.\n");

    // ------------------------------------------------------------------
    // 8. Watch Party, Subscriptions, Razorpay & Comments across any IP/city
    // ------------------------------------------------------------------
    console.log("👉 [8/8] Testing Watch Party creation/join, Subscriptions & Razorpay across different IPs...");

    const otherDevice = "other-viewer-device-001";
    await TrustedDevice.create({
      user: otherUser._id,
      hashedDeviceId: hashDeviceId(otherDevice),
      ip: "198.51.100.77",
      otpVerified: true,
      isTrusted: true,
      isRevoked: false,
      lastLoginAt: new Date(),
    });

    const subRes = await request(app)
      .get("/subscription/me")
      .set("Authorization", userToken)
      .set("x-device-id", device1)
      .set("x-forwarded-for", "198.51.100.90");
    assert.strictEqual(subRes.status, 200);

    const goldOrderRes = await request(app)
      .post("/payment/create-order")
      .set("Authorization", userToken)
      .set("x-device-id", device1)
      .set("x-forwarded-for", "198.51.100.90")
      .send({ planId: "gold" });
    assert.strictEqual(goldOrderRes.status, 200);
    assert(goldOrderRes.body.orderId);

    const razorpayPaymentId = "pay_device_only_gold_001";
    const validSignature = crypto
      .createHmac("sha256", process.env.RAZORPAY_KEY_SECRET)
      .update(`${goldOrderRes.body.orderId}|${razorpayPaymentId}`)
      .digest("hex");

    const verifyGoldPayment = await request(app)
      .post("/payment/verify")
      .set("Authorization", userToken)
      .set("x-device-id", device1)
      .set("x-forwarded-for", "198.51.100.90")
      .send({
        razorpay_order_id: goldOrderRes.body.orderId,
        razorpay_payment_id: razorpayPaymentId,
        razorpay_signature: validSignature,
      });
    assert.strictEqual(verifyGoldPayment.status, 200);
    assert.strictEqual(verifyGoldPayment.body.success, true);

    const testPartyVideo = await Video.create({
      videotitle: "Zero-Location Watch Party Video",
      filename: "zero-loc-party.mp4",
      filetype: "video/mp4",
      filepath: "uploads/zero-loc-party.mp4",
      filesize: "10MB",
      videochanel: "SecChannel",
      uploader: user._id,
    });

    // Host creates Watch Party from IP 198.51.100.90
    const createPartyRes = await request(app)
      .post("/watch-party/create")
      .set("Authorization", userToken)
      .set("x-device-id", device1)
      .set("x-forwarded-for", "198.51.100.90")
      .send({ videoId: testPartyVideo._id.toString() });
    assert.strictEqual(createPartyRes.status, 201, "Watch Party creation must succeed without location verification");
    const createdPartyId = createPartyRes.body.party.partyId;

    // Host gets, joins, and connects Socket.IO to Watch Party from another IP (203.0.113.200)
    const getPartyRes = await request(app)
      .get(`/watch-party/${createdPartyId}`)
      .set("Authorization", userToken)
      .set("x-device-id", device1)
      .set("x-forwarded-for", "203.0.113.200");
    assert.strictEqual(getPartyRes.status, 200);

    const joinHostRes = await request(app)
      .post("/watch-party/join")
      .set("Authorization", userToken)
      .set("x-device-id", device1)
      .set("x-forwarded-for", "203.0.113.200")
      .send({ partyId: createdPartyId });
    assert.strictEqual(joinHostRes.status, 200);

    // Another user with a trusted device joins Watch Party from another IP (198.51.100.77 -> 203.0.113.210)
    const joinOtherRes = await request(app)
      .post("/watch-party/join")
      .set("Authorization", otherToken)
      .set("x-device-id", otherDevice)
      .set("x-forwarded-for", "203.0.113.210")
      .send({ partyId: createdPartyId });
    assert.strictEqual(joinOtherRes.status, 200, "Participant on trusted device must join Watch Party from any IP/city");

    const partySocket = await connectSocketExpectSuccess(
      socketUrl,
      { token: `test-token-${user.email}`, deviceId: device1 },
      { "x-forwarded-for": "203.0.113.200" }
    );
    partySocket.disconnect();

    const verStatusRes = await request(app)
      .get("/auth/verification-status")
      .set("Authorization", userToken)
      .set("x-device-id", device1)
      .set("x-forwarded-for", "203.0.113.200");
    assert.strictEqual(verStatusRes.status, 200);
    assert.strictEqual(verStatusRes.body.authenticated, true);
    assert.strictEqual(verStatusRes.body.deviceTrusted, true);
    assert.strictEqual(verStatusRes.body.otpVerified, true);
    assert.strictEqual(verStatusRes.body.locationVerified, undefined);

    const commentRes = await request(app)
      .post("/comment/postcomment")
      .set("Authorization", userToken)
      .set("x-device-id", device1)
      .set("x-forwarded-for", "203.0.113.200")
      .send({
        videoid: testPartyVideo._id.toString(),
        userid: user._id.toString(),
        commentbody: "Great Watch Party without location errors!",
        usercommented: "Security Enforcer",
      });
    assert.strictEqual(commentRes.status, 200);

    // Unverified device must still be blocked from Watch Party & Payment
    const unverifiedPartyAttempt = await request(app)
      .post("/watch-party/create")
      .set("Authorization", userToken)
      .set("x-device-id", "unverified-random-device-xyz")
      .set("x-forwarded-for", "203.0.113.10")
      .send({ videoId: testPartyVideo._id.toString() });
    assert.strictEqual(unverifiedPartyAttempt.status, 403);
    assert.strictEqual(unverifiedPartyAttempt.body.requiresOtp, true);

    // Confirm ZERO external GeoIP HTTP calls were made during the entire suite!
    const geoCalls = externalFetchUrls.filter(
      (u) =>
        u.includes("ipwho.is") ||
        u.includes("ipapi.co") ||
        u.includes("geojs.io") ||
        u.includes("freeipapi.com")
    );
    assert.strictEqual(geoCalls.length, 0, "Zero external GeoIP API calls may occur");

    console.log("   ✅ Watch Party, Subscriptions, Razorpay & Comments verified across IPs with 0 GeoIP calls.\n");

    console.log("=======================================================================");
    console.log(" 🎉 ALL 8 DEVICE-ONLY SECURITY & WATCH PARTY SUITES PASSED 100%!       ");
    console.log("=======================================================================");
  } finally {
    global.fetch = originalFetch;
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
