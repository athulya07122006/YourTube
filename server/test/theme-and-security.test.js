import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import request from "supertest";
import assert from "assert";

process.env.NODE_ENV = "test";
process.env.RAZORPAY_KEY_ID = "rzp_test_mockkey123456";
process.env.RAZORPAY_KEY_SECRET = "mock_secret_key_abcdef123456";

import { app } from "../index.js";
import { connectDB, closeDB } from "../config/db.js";
import User from "../Modals/Auth.js";
import TrustedDevice from "../Modals/TrustedDevice.js";
import LoginHistory from "../Modals/LoginHistory.js";
import OTPChallenge from "../Modals/OTPChallenge.js";
import {
  calculateISTTheme,
  resolveTheme,
  getISTTimeComponents,
} from "../services/themeService.js";
import {
  hashDeviceId,
  evaluateLoginSecurity,
} from "../services/securityService.js";
import {
  hashOtp,
  verifyOTPChallenge,
  createAndSendOTPChallenge,
  resendOTP,
} from "../services/otpService.js";
import { trustDeviceForUser } from "./fixtures/trustedDeviceFixture.js";

async function runThemeAndSecurityTests() {
  console.log("==================================================");
  console.log(" YOURTUBE TIME-BASED THEME & ADAPTIVE LOGIN TESTS ");
  console.log("==================================================\n");

  let mongod;
  let testUser;
  let otherUser;

  try {
    console.log("👉 [1/6] Setting up In-Memory MongoDB & Test Fixtures...");
    mongod = await MongoMemoryServer.create();
    const uri = mongod.getUri();
    process.env.DB_URL = uri;
    await connectDB(uri);

    testUser = await User.create({
      email: "security.user@example.com",
      name: "Security User",
      channelname: "Security Channel",
      themePreference: "auto",
      resolvedTheme: "dark",
    });

    otherUser = await User.create({
      email: "other.user@example.com",
      name: "Other User",
      channelname: "Other Channel",
      themePreference: "auto",
    });

    console.log("   ✅ MongoDB ready & test users created.\n");

    // -------------------------------------------------------------
    // PART A: TIME-BASED THEME TESTS (IST: Asia/Kolkata)
    // -------------------------------------------------------------
    console.log("👉 [2/6] Testing Time-Based Theme Management (IST Boundary Cases)...");

    // Helper to create Date for a specific IST time (UTC = IST - 5h 30m)
    // 09:59 IST = 04:29 UTC
    const date0959 = new Date("2026-11-25T04:29:00.000Z");
    const theme0959 = calculateISTTheme(date0959);
    assert.strictEqual(theme0959, "dark", "09:59 IST must evaluate to dark mode");

    // 10:00 IST = 04:30 UTC
    const date1000 = new Date("2026-11-25T04:30:00.000Z");
    const theme1000 = calculateISTTheme(date1000);
    assert.strictEqual(theme1000, "light", "10:00 IST must evaluate to light mode");

    // 11:00 IST = 05:30 UTC
    const date1100 = new Date("2026-11-25T05:30:00.000Z");
    const theme1100 = calculateISTTheme(date1100);
    assert.strictEqual(theme1100, "light", "11:00 IST must evaluate to light mode");

    // 11:59 IST = 06:29 UTC
    const date1159 = new Date("2026-11-25T06:29:00.000Z");
    const theme1159 = calculateISTTheme(date1159);
    assert.strictEqual(theme1159, "light", "11:59 IST must evaluate to light mode");

    // 12:00 IST = 06:30 UTC
    const date1200 = new Date("2026-11-25T06:30:00.000Z");
    const theme1200 = calculateISTTheme(date1200);
    assert.strictEqual(theme1200, "dark", "12:00 IST must evaluate to dark mode");

    // Manual overrides
    assert.strictEqual(resolveTheme("light", date0959), "light", "Manual Light must override 09:59 IST Dark");
    assert.strictEqual(resolveTheme("dark", date1100), "dark", "Manual Dark must override 11:00 IST Light");
    assert.strictEqual(resolveTheme("auto", date1100), "light", "Auto must evaluate to Light at 11:00 IST");

    console.log("   ✅ IST boundary calculations verified: 09:59(dark), 10:00(light), 11:00(light), 11:59(light), 12:00(dark)\n");

    // -------------------------------------------------------------
    // PART B: THEME API ENDPOINTS (GET & PATCH /user/theme)
    // -------------------------------------------------------------
    console.log("👉 [3/6] Testing Theme API Endpoints (/user/theme)...");
    const themeDeviceId = "theme_preverified_device_001";
    await trustDeviceForUser(testUser._id, themeDeviceId, { city: "Kochi", state: "Kerala" });

    // 1. GET /user/theme
    const getThemeRes = await request(app)
      .get("/user/theme")
      .set("Authorization", `Bearer test-token-${testUser.email}`)
      .set("x-device-id", themeDeviceId)
      .set("x-test-city", "Kochi")
      .set("x-test-state", "Kerala");
    assert.strictEqual(getThemeRes.status, 200);
    assert.strictEqual(getThemeRes.body.themePreference, "auto");
    assert(getThemeRes.body.serverTimeIST, "Must return serverTimeIST string");

    // 2. PATCH /user/theme -> 'dark'
    const patchDarkRes = await request(app)
      .patch("/user/theme")
      .set("Authorization", `Bearer test-token-${testUser.email}`)
      .set("x-device-id", themeDeviceId)
      .set("x-test-city", "Kochi")
      .set("x-test-state", "Kerala")
      .send({ themePreference: "dark" });
    assert.strictEqual(patchDarkRes.status, 200);
    assert.strictEqual(patchDarkRes.body.themePreference, "dark");
    assert.strictEqual(patchDarkRes.body.resolvedTheme, "dark");

    // 3. PATCH /user/theme -> 'light'
    const patchLightRes = await request(app)
      .patch("/user/theme")
      .set("Authorization", `Bearer test-token-${testUser.email}`)
      .set("x-device-id", themeDeviceId)
      .set("x-test-city", "Kochi")
      .set("x-test-state", "Kerala")
      .send({ themePreference: "light" });
    assert.strictEqual(patchLightRes.status, 200);
    assert.strictEqual(patchLightRes.body.themePreference, "light");
    assert.strictEqual(patchLightRes.body.resolvedTheme, "light");

    // 4. Verify MongoDB persistence
    const updatedInDb = await User.findById(testUser._id);
    assert.strictEqual(updatedInDb.themePreference, "light");

    // 5. Invalid preference rejected
    const invalidPrefRes = await request(app)
      .patch("/user/theme")
      .set("Authorization", `Bearer test-token-${testUser.email}`)
      .set("x-device-id", themeDeviceId)
      .set("x-test-city", "Kochi")
      .set("x-test-state", "Kerala")
      .send({ themePreference: "invalid-blue-theme" });
    assert.strictEqual(invalidPrefRes.status, 400);

    // 6. Switch back to 'auto'
    await request(app)
      .patch("/user/theme")
      .set("Authorization", `Bearer test-token-${testUser.email}`)
      .set("x-device-id", themeDeviceId)
      .set("x-test-city", "Kochi")
      .set("x-test-state", "Kerala")
      .send({ themePreference: "auto" });

    // Clean up temporary Part B trusted device before testing cold Adaptive Login Security in Part C
    await TrustedDevice.deleteMany({ user: testUser._id });

    console.log("   ✅ Theme API (GET & PATCH /user/theme) verified with MongoDB persistence.\n");

    // -------------------------------------------------------------
    // PART C: ADAPTIVE LOGIN SECURITY & DEVICE RECOGNITION
    // -------------------------------------------------------------
    console.log("👉 [4/6] Testing Adaptive Login Security (New Device / New Location)...");

    const deviceAId = "device_test_secret_aaa_111";
    const deviceBId = "device_test_secret_bbb_222";

    // 1. First login from Device A in Kochi, Kerala -> Untrusted device -> OTP required
    const check1Res = await request(app)
      .post("/auth/login-security/check")
      .set("Authorization", `Bearer test-token-${testUser.email}`)
      .set("x-device-id", deviceAId)
      .set("x-test-city", "Kochi")
      .set("x-test-state", "Kerala")
      .send();

    assert.strictEqual(check1Res.status, 200);
    assert.strictEqual(check1Res.body.status, "otp_required");
    assert(check1Res.body.challengeId, "Must return challengeId");
    assert(check1Res.body.maskedDestination, "Must return maskedDestination");

    const challenge1Id = check1Res.body.challengeId;
    const testOtp1 = check1Res.body._testOtp;
    assert(testOtp1, "Test environment must provide testOtp for assertion");

    // 2. Incorrect OTP rejected with remaining attempts
    const wrongOtpRes = await request(app)
      .post("/auth/otp/verify")
      .set("Authorization", `Bearer test-token-${testUser.email}`)
      .send({ challengeId: challenge1Id, otp: "000000" });
    assert.strictEqual(wrongOtpRes.status, 400);
    assert(wrongOtpRes.body.message.includes("Incorrect OTP") || wrongOtpRes.body.message.includes("Incorrect verification code"));
    assert.strictEqual(wrongOtpRes.body.remainingAttempts, 4);

    // 3. Correct OTP verified -> Device A trusted
    const verify1Res = await request(app)
      .post("/auth/otp/verify")
      .set("Authorization", `Bearer test-token-${testUser.email}`)
      .send({ challengeId: challenge1Id, otp: testOtp1 });
    assert.strictEqual(verify1Res.status, 200);
    assert.strictEqual(verify1Res.body.success, true);

    // Verify DB TrustedDevice
    const trustedA = await TrustedDevice.findOne({
      user: testUser._id,
      hashedDeviceId: hashDeviceId(deviceAId),
    });
    assert(trustedA);
    assert.strictEqual(trustedA.isTrusted, true);
    assert.strictEqual(trustedA.isRevoked, false);
    assert.strictEqual(trustedA.city, "Kochi");
    assert.strictEqual(trustedA.state, "Kerala");

    // 4. Repeated check from Device A in Kochi -> Recognized device & location -> ALLOWED without OTP!
    const check2Res = await request(app)
      .post("/auth/login-security/check")
      .set("Authorization", `Bearer test-token-${testUser.email}`)
      .set("x-device-id", deviceAId)
      .set("x-test-city", "Kochi")
      .set("x-test-state", "Kerala")
      .send();
    assert.strictEqual(check2Res.status, 200);
    assert.strictEqual(check2Res.body.status, "allowed", "Recognized device & city must be allowed without OTP");

    // 5. Login from Device A but NEW CITY (Mumbai, Maharashtra) -> OTP required
    const check3Res = await request(app)
      .post("/auth/login-security/check")
      .set("Authorization", `Bearer test-token-${testUser.email}`)
      .set("x-device-id", deviceAId)
      .set("x-test-city", "Mumbai")
      .set("x-test-state", "Maharashtra")
      .send();
    assert.strictEqual(check3Res.status, 200);
    assert.strictEqual(check3Res.body.status, "otp_required", "New city must require OTP");
    assert(check3Res.body.reason.includes("Mumbai"));

    // Verify Mumbai OTP
    await request(app)
      .post("/auth/otp/verify")
      .set("Authorization", `Bearer test-token-${testUser.email}`)
      .send({ challengeId: check3Res.body.challengeId, otp: check3Res.body._testOtp });

    // 6. Login from completely NEW DEVICE B in Kochi -> OTP required
    const check4Res = await request(app)
      .post("/auth/login-security/check")
      .set("Authorization", `Bearer test-token-${testUser.email}`)
      .set("x-device-id", deviceBId)
      .set("x-test-city", "Kochi")
      .set("x-test-state", "Kerala")
      .send();
    assert.strictEqual(check4Res.status, 200);
    assert.strictEqual(check4Res.body.status, "otp_required", "Unrecognized device B must require OTP");

    console.log("   ✅ Adaptive security verified: Recognized device allowed, new device/city/state require OTP.\n");

    // -------------------------------------------------------------
    // PART D: OTP HARDENING & SECURITY CONSTRAINTS
    // -------------------------------------------------------------
    console.log("👉 [5/6] Testing OTP Hardening (Single-Use, Expiry, Rate-Limiting & Max Attempts)...");

    // 1. Replay attack prevention: reusing an already-used OTP
    const replayRes = await request(app)
      .post("/auth/otp/verify")
      .set("Authorization", `Bearer test-token-${testUser.email}`)
      .send({ challengeId: challenge1Id, otp: testOtp1 });
    assert(replayRes.status === 400 || replayRes.status === 410);
    assert(replayRes.body.message.includes("expired") || replayRes.body.message.includes("already been used") || replayRes.body.message.includes("Please request a new one"));

    // 2. Expired challenge rejection
    const expiredChallenge = await OTPChallenge.create({
      user: testUser._id,
      challengeId: "expired_challenge_test_001",
      hashedOtp: hashOtp("123456"),
      destination: testUser.email,
      expiresAt: new Date(Date.now() - 10000), // in the past
      lastSentAt: new Date(Date.now() - 100000),
    });

    const verifyExpiredRes = await request(app)
      .post("/auth/otp/verify")
      .set("Authorization", `Bearer test-token-${testUser.email}`)
      .send({ challengeId: expiredChallenge.challengeId, otp: "123456" });
    assert(verifyExpiredRes.status === 400 || verifyExpiredRes.status === 410);
    assert(verifyExpiredRes.body.message.includes("expired") || verifyExpiredRes.body.message.includes("Your OTP has expired"));

    // 3. Max attempts enforcement (5 attempts)
    const bruteChallenge = await OTPChallenge.create({
      user: testUser._id,
      challengeId: "brute_force_challenge_002",
      hashedOtp: hashOtp("654321"),
      destination: testUser.email,
      attempts: 4, // 4 failed attempts already
      maxAttempts: 5,
      expiresAt: new Date(Date.now() + 300000),
      lastSentAt: new Date(),
    });

    // 5th failed attempt
    const attempt5Res = await request(app)
      .post("/auth/otp/verify")
      .set("Authorization", `Bearer test-token-${testUser.email}`)
      .send({ challengeId: bruteChallenge.challengeId, otp: "000000" });
    assert(attempt5Res.status === 400 || attempt5Res.status === 429);

    // 6th attempt must be blocked
    const attempt6Res = await request(app)
      .post("/auth/otp/verify")
      .set("Authorization", `Bearer test-token-${testUser.email}`)
      .send({ challengeId: bruteChallenge.challengeId, otp: "654321" }); // even with correct OTP!
    assert(attempt6Res.status === 400 || attempt6Res.status === 429);
    assert(attempt6Res.body.message.includes("Too many incorrect attempts") || attempt6Res.body.message.includes("Maximum verification attempts exceeded"));

    // 4. Cooldown enforcement on resend
    const freshChallenge = await OTPChallenge.create({
      user: testUser._id,
      challengeId: "cooldown_test_003",
      hashedOtp: hashOtp("111222"),
      destination: testUser.email,
      expiresAt: new Date(Date.now() + 300000),
      lastSentAt: new Date(), // sent just now
    });

    const earlyResendRes = await request(app)
      .post("/auth/otp/send")
      .set("Authorization", `Bearer test-token-${testUser.email}`)
      .send({ challengeId: freshChallenge.challengeId });
    assert.strictEqual(earlyResendRes.status, 429, "Resend before 60s cooldown must return 429");
    assert(earlyResendRes.body.message.includes("Please wait"));

    console.log("   ✅ OTP hardening verified: Single-use enforced, expiry checked, max 5 attempts blocked, 60s cooldown.\n");

    // -------------------------------------------------------------
    // PART E: TRUSTED DEVICE MANAGEMENT & REVOCATION
    // -------------------------------------------------------------
    console.log("👉 [6/6] Testing Trusted Device Management & Revocation...");

    // 1. GET /user/devices returns user's devices
    const listDevRes = await request(app)
      .get("/user/devices")
      .set("Authorization", `Bearer test-token-${testUser.email}`)
      .set("x-device-id", deviceAId)
      .set("x-test-city", "Mumbai")
      .set("x-test-state", "Maharashtra");
    assert.strictEqual(listDevRes.status, 200);
    assert(Array.isArray(listDevRes.body.devices));
    assert(listDevRes.body.devices.length >= 1);

    const deviceToRevoke = listDevRes.body.devices[0];

    // 2. Unauthorized user cannot revoke another user's device
    const otherUserDevId = "other_user_trusted_device_001";
    await trustDeviceForUser(otherUser._id, otherUserDevId, { city: "Kochi", state: "Kerala" });
    const unauthRevokeRes = await request(app)
      .delete(`/user/devices/${deviceToRevoke._id}`)
      .set("Authorization", `Bearer test-token-${otherUser.email}`)
      .set("x-device-id", otherUserDevId)
      .set("x-test-city", "Kochi")
      .set("x-test-state", "Kerala");
    assert.strictEqual(unauthRevokeRes.status, 403, "Cannot revoke another user's device");

    // 3. Authorized owner revokes device
    const revokeRes = await request(app)
      .delete(`/user/devices/${deviceToRevoke._id}`)
      .set("Authorization", `Bearer test-token-${testUser.email}`)
      .set("x-device-id", deviceAId)
      .set("x-test-city", "Mumbai")
      .set("x-test-state", "Maharashtra");
    assert.strictEqual(revokeRes.status, 200);
    assert.strictEqual(revokeRes.body.success, true);

    // 4. Revoked device requires OTP on next login!
    const checkRevokedRes = await request(app)
      .post("/auth/login-security/check")
      .set("Authorization", `Bearer test-token-${testUser.email}`)
      .set("x-device-id", deviceAId)
      .set("x-test-city", "Kochi")
      .set("x-test-state", "Kerala")
      .send();
    assert.strictEqual(checkRevokedRes.status, 200);
    assert.strictEqual(checkRevokedRes.body.status, "otp_required", "Revoked device must require OTP again");
    assert(checkRevokedRes.body.reason.includes("revoked"));

    // 5. GET /user/login-history returns audit records (via another trusted device for testUser)
    const auditViewerDeviceId = "audit_viewer_trusted_device_001";
    await trustDeviceForUser(testUser._id, auditViewerDeviceId, { city: "Kochi", state: "Kerala" });
    const histRes = await request(app)
      .get("/user/login-history")
      .set("Authorization", `Bearer test-token-${testUser.email}`)
      .set("x-device-id", auditViewerDeviceId)
      .set("x-test-city", "Kochi")
      .set("x-test-state", "Kerala");
    assert.strictEqual(histRes.status, 200);
    assert(Array.isArray(histRes.body.history));
    assert(histRes.body.history.length >= 2);

    console.log("   ✅ Trusted device lifecycle verified: list, ownership protection, revocation, and audit logging.\n");

    console.log("==================================================");
    console.log("🎉 ALL TIME-BASED THEME & SECURITY TESTS PASSED!  ");
    console.log("==================================================");
  } finally {
    await closeDB();
    if (mongod) {
      await mongod.stop();
    }
  }
}

runThemeAndSecurityTests().catch((err) => {
  console.error("❌ Theme & Security Test Suite Failed:", err);
  process.exit(1);
});
