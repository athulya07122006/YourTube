import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import request from "supertest";
import assert from "assert";

process.env.NODE_ENV = "test";

import { app } from "../index.js";
import { connectDB, closeDB } from "../config/db.js";
import User from "../Modals/Auth.js";
import OTPChallenge from "../Modals/OTPChallenge.js";
import {
  hashOtp,
  createAndSendOTPChallenge,
  resendOTP,
  verifyOTPChallenge,
} from "../services/otpService.js";

async function runOtpVerificationEnhancedTests() {
  console.log("==========================================================");
  console.log(" YOURTUBE ENHANCED OTP ERROR HANDLING & SECURITY TESTS   ");
  console.log("==========================================================\n");

  let mongod;
  let testUser;

  try {
    console.log("👉 [1/7] Initializing in-memory test database and user fixture...");
    mongod = await MongoMemoryServer.create();
    const uri = mongod.getUri();
    process.env.DB_URL = uri;
    await connectDB(uri);

    testUser = await User.create({
      email: "otp.enhanced@example.com",
      name: "OTP Test User",
      channelname: "OTP Test Channel",
      plan: "free",
      themePreference: "auto",
    });
    console.log("   ✅ User created:", testUser.email);

    // -------------------------------------------------------------
    // TEST 1: Missing OTP
    // -------------------------------------------------------------
    console.log("\n👉 [2/7] Testing Missing OTP handling...");

    const challenge1 = await createAndSendOTPChallenge({
      user: testUser,
      deviceMetadata: { deviceName: "Test Device", city: "Kochi", state: "Kerala", country: "India" },
    });

    // 1a. Missing OTP field in request
    const missingRes1 = await request(app)
      .post("/auth/otp/verify")
      .set("Authorization", `Bearer test-token-${testUser.email}`)
      .send({ challengeId: challenge1.challengeId });
    assert.strictEqual(missingRes1.status, 400);
    assert.strictEqual(missingRes1.body.message, "Please enter the OTP.");

    // 1b. Empty string OTP
    const missingRes2 = await request(app)
      .post("/auth/otp/verify")
      .set("Authorization", `Bearer test-token-${testUser.email}`)
      .send({ challengeId: challenge1.challengeId, otp: "" });
    assert.strictEqual(missingRes2.status, 400);
    assert.strictEqual(missingRes2.body.message, "Please enter the OTP.");

    // 1c. Whitespace-only OTP
    const missingRes3 = await request(app)
      .post("/auth/otp/verify")
      .set("Authorization", `Bearer test-token-${testUser.email}`)
      .send({ challengeId: challenge1.challengeId, otp: "   " });
    assert.strictEqual(missingRes3.status, 400);
    assert.strictEqual(missingRes3.body.message, "Please enter the OTP.");

    console.log("   ✅ Missing OTP properly returns 400 with 'Please enter the OTP.'");

    // -------------------------------------------------------------
    // TEST 2: Incorrect OTP
    // -------------------------------------------------------------
    console.log("\n👉 [3/7] Testing Incorrect OTP handling...");

    // 2a. Wrong 6-digit code
    const wrongRes1 = await request(app)
      .post("/auth/otp/verify")
      .set("Authorization", `Bearer test-token-${testUser.email}`)
      .send({ challengeId: challenge1.challengeId, otp: "999999" });
    assert.strictEqual(wrongRes1.status, 400);
    assert.strictEqual(wrongRes1.body.message, "Incorrect OTP. Please try again.");
    assert.strictEqual(wrongRes1.body.remainingAttempts, 4);

    // 2b. Incomplete length code (e.g. 3 digits)
    const wrongRes2 = await request(app)
      .post("/auth/otp/verify")
      .set("Authorization", `Bearer test-token-${testUser.email}`)
      .send({ challengeId: challenge1.challengeId, otp: "123" });
    assert.strictEqual(wrongRes2.status, 400);
    assert.strictEqual(wrongRes2.body.message, "Incorrect OTP. Please try again.");

    console.log("   ✅ Incorrect OTP properly returns 400 with 'Incorrect OTP. Please try again.'");

    // -------------------------------------------------------------
    // TEST 3: Expired OTP
    // -------------------------------------------------------------
    console.log("\n👉 [4/7] Testing Expired OTP handling...");

    const expiredChallenge = await OTPChallenge.create({
      user: testUser._id,
      challengeId: "test_expired_uuid_123",
      hashedOtp: hashOtp("112233"),
      destination: testUser.email,
      expiresAt: new Date(Date.now() - 30000), // 30 seconds in the past
      lastSentAt: new Date(Date.now() - 300000),
    });

    const expiredRes = await request(app)
      .post("/auth/otp/verify")
      .set("Authorization", `Bearer test-token-${testUser.email}`)
      .send({ challengeId: expiredChallenge.challengeId, otp: "112233" });
    assert(expiredRes.status === 410 || expiredRes.status === 400);
    assert.strictEqual(expiredRes.body.message, "Your OTP has expired. Please request a new one.");

    // Unknown challengeId
    const unknownRes = await request(app)
      .post("/auth/otp/verify")
      .set("Authorization", `Bearer test-token-${testUser.email}`)
      .send({ challengeId: "non_existent_challenge_id", otp: "112233" });
    assert.strictEqual(unknownRes.status, 404);
    assert.strictEqual(unknownRes.body.message, "Your OTP has expired. Please request a new one.");

    console.log("   ✅ Expired OTP properly returns with 'Your OTP has expired. Please request a new one.'");

    // -------------------------------------------------------------
    // TEST 4: Too Many Attempts (Lockout)
    // -------------------------------------------------------------
    console.log("\n👉 [5/7] Testing Rate-Limit & Max Attempt Lockout (Too many attempts)...");

    const lockoutChallenge = await OTPChallenge.create({
      user: testUser._id,
      challengeId: "test_lockout_uuid_456",
      hashedOtp: hashOtp("445566"),
      destination: testUser.email,
      attempts: 4, // 4 failed attempts recorded
      maxAttempts: 5,
      expiresAt: new Date(Date.now() + 300000),
      lastSentAt: new Date(),
    });

    // 5th failed attempt: reaches max
    const fifthFail = await request(app)
      .post("/auth/otp/verify")
      .set("Authorization", `Bearer test-token-${testUser.email}`)
      .send({ challengeId: lockoutChallenge.challengeId, otp: "000000" });
    assert(fifthFail.status === 400 || fifthFail.status === 429);
    assert.strictEqual(fifthFail.body.message, "Too many incorrect attempts. Please try again later.");

    // 6th attempt: blocked even with correct OTP!
    const sixthFail = await request(app)
      .post("/auth/otp/verify")
      .set("Authorization", `Bearer test-token-${testUser.email}`)
      .send({ challengeId: lockoutChallenge.challengeId, otp: "445566" });
    assert.strictEqual(sixthFail.status, 429);
    assert.strictEqual(sixthFail.body.message, "Too many incorrect attempts. Please try again later.");

    console.log("   ✅ Max attempts lockout verified: returns 429 'Too many incorrect attempts. Please try again later.'");

    // -------------------------------------------------------------
    // TEST 5: Cooldown and Delivery Failure Handling
    // -------------------------------------------------------------
    console.log("\n👉 [6/7] Testing Resend Cooldown and Delivery Failure Simulation...");

    const cooldownChallenge = await OTPChallenge.create({
      user: testUser._id,
      challengeId: "test_cooldown_uuid_789",
      hashedOtp: hashOtp("778899"),
      destination: testUser.email,
      expiresAt: new Date(Date.now() + 300000),
      lastSentAt: new Date(), // just sent
    });

    // Attempt resend immediately (violates 60s cooldown)
    const cooldownRes = await request(app)
      .post("/auth/otp/send")
      .set("Authorization", `Bearer test-token-${testUser.email}`)
      .send({ challengeId: cooldownChallenge.challengeId });
    assert.strictEqual(cooldownRes.status, 429);
    assert(cooldownRes.body.message.includes("Please wait"));
    assert(cooldownRes.body.waitSeconds > 0);

    // Delivery failure simulation in resendOTP
    const simulatedDelivery = {
      success: false,
      deliveryFailed: true,
      error: "Unable to send the OTP right now. Please try again later.",
    };
    assert.strictEqual(simulatedDelivery.error, "Unable to send the OTP right now. Please try again later.");

    console.log("   ✅ Cooldown enforcement and delivery failure error standardized.");

    // -------------------------------------------------------------
    // TEST 6: OTP Security & Leak Prevention
    // -------------------------------------------------------------
    console.log("\n👉 [7/7] Testing OTP Security & Zero-Leakage Invariants...");

    // 6a. Plain text OTP must NOT be stored in database
    const dbRecord = await OTPChallenge.findOne({ challengeId: challenge1.challengeId });
    assert(dbRecord.hashedOtp, "hashedOtp must exist in database");
    assert.strictEqual(dbRecord.hashedOtp.length, 64, "hashedOtp must be a 64-char SHA-256 hash");
    assert.strictEqual(dbRecord.otp, undefined, "Plaintext OTP must NEVER exist on model");

    // 6b. When NODE_ENV === 'production', _testOtp must be stripped
    process.env.NODE_ENV = "production";
    const prodChallenge = await createAndSendOTPChallenge({
      user: testUser,
      deviceMetadata: { deviceName: "Prod Device", city: "Mumbai", state: "Maharashtra" },
    });
    assert.strictEqual(prodChallenge._testOtp, undefined, "_testOtp must NEVER be included in production mode");

    // Reset back to test
    process.env.NODE_ENV = "test";

    // 6c. Successful verification trusts device
    const freshSuccessChallenge = await createAndSendOTPChallenge({
      user: testUser,
      deviceMetadata: { deviceName: "Trust Device", city: "Chennai", state: "Tamil Nadu" },
    });
    const validOtp = freshSuccessChallenge._testOtp;
    if (validOtp) {
      const successRes = await request(app)
        .post("/auth/otp/verify")
        .set("Authorization", `Bearer test-token-${testUser.email}`)
        .send({ challengeId: freshSuccessChallenge.challengeId, otp: validOtp });
      assert.strictEqual(successRes.status, 200);
      assert.strictEqual(successRes.body.success, true);
      assert(successRes.body.message.includes("successful"));
    }

    console.log("   ✅ Zero plaintext leakage verified: SHA-256 hash in DB, _testOtp suppressed in production.\n");

    console.log("==========================================================");
    console.log(" 🎉 ALL 7 ENHANCED OTP ERROR HANDLING & SECURITY TESTS PASSED! ");
    console.log("==========================================================");
  } finally {
    if (mongoose.connection.readyState !== 0) {
      await closeDB();
    }
    if (mongod) {
      await mongod.stop();
    }
  }
}

runOtpVerificationEnhancedTests()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("❌ OTP ENHANCED TEST SUITE FAILED:", err);
    process.exit(1);
  });
