import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import request from "supertest";
import assert from "assert";

process.env.NODE_ENV = "test";
process.env.RAZORPAY_KEY_ID = "rzp_test_otp_reg_mock";
process.env.RAZORPAY_KEY_SECRET = "otp_reg_secret_123456";

import { app } from "../index.js";
import { connectDB, closeDB } from "../config/db.js";
import User from "../Modals/Auth.js";
import TrustedDevice from "../Modals/TrustedDevice.js";
import OTPChallenge from "../Modals/OTPChallenge.js";
import { clearGeoCache, hashDeviceId } from "../services/securityService.js";
import { checkLoginSecurity, sendOtp } from "../controllers/security.js";

const mockResRecorder = () => {
  const state = { status: 200, body: null, cookies: [] };
  const res = {
    cookie(name, val, opts) {
      state.cookies.push({ name, val, opts });
    },
    status(code) {
      state.status = code;
      return res;
    },
    json(payload) {
      state.body = payload;
      return res;
    },
  };
  return { res, state };
};

async function runOtpDeliveryRegressionTests() {
  console.log("=======================================================================");
  console.log("   YOURTUBE OTP EMAIL DELIVERY REGRESSION & RECIPIENT TEST SUITE       ");
  console.log("=======================================================================\n");

  const originalFetch = global.fetch;
  const savedEnv = {
    BREVO_API_KEY: process.env.BREVO_API_KEY,
    BREVO_FROM_EMAIL: process.env.BREVO_FROM_EMAIL,
    BREVO_FROM_NAME: process.env.BREVO_FROM_NAME,
    NODE_ENV: process.env.NODE_ENV,
  };

  let mongod;

  try {
    mongod = await MongoMemoryServer.create();
    const uri = mongod.getUri();
    process.env.DB_URL = uri;
    await connectDB(uri);

    let brevoRequests = [];
    let brevoMode = "success";

    const installFetch = () => {
      global.fetch = async (url, options = {}) => {
        const strUrl = String(url);
        if (strUrl.startsWith("https://api.brevo.com/v3/smtp/email")) {
          const parsedBody = options.body ? JSON.parse(options.body) : {};
          brevoRequests.push({
            url: strUrl,
            headers: options.headers || {},
            body: parsedBody,
          });

          if (brevoMode === "api_failure") {
            return {
              ok: false,
              status: 401,
              json: async () => ({
                code: "unauthorized",
                message: "Key not found",
              }),
            };
          }

          if (brevoMode === "timeout") {
            throw new Error("The operation was aborted due to timeout");
          }

          return {
            ok: true,
            status: 201,
            json: async () => ({ messageId: `<otp-reg-${brevoRequests.length}@brevo>` }),
          };
        }

        // Mock GeoIP consistently for Kochi, Kerala
        if (strUrl.includes("203.0.113.50")) {
          return {
            ok: true,
            status: 200,
            headers: { get: () => "application/json" },
            json: async () => ({
              success: true,
              city: "Kochi",
              region: "Kerala",
              country: "India",
            }),
          };
        }

        return {
          ok: true,
          status: 200,
          headers: { get: () => "application/json" },
          json: async () => ({ success: false }),
        };
      };
    };

    installFetch();
    process.env.BREVO_API_KEY = '"xkeysib-quoted-key-regression-001"';
    process.env.BREVO_FROM_EMAIL = '"YourTube Security <security@yourtube.app>"';
    process.env.BREVO_FROM_NAME = '"YourTube Team"';

    // ------------------------------------------------------------------
    // 1. Email/dev login + OTP delivery to registered email + Brevo recipient check
    // ------------------------------------------------------------------
    console.log("👉 [1/6] Testing email/dev login & Brevo recipient + quote-safe config parsing...");
    process.env.NODE_ENV = "development";
    const devLoginRes = await request(app)
      .post("/user/login")
      .send({
        email: "  DevLogin.User@Example.com  ",
        name: "Dev Login User",
      });
    assert.strictEqual(devLoginRes.status, 201);
    assert.strictEqual(devLoginRes.body.result.email, "devlogin.user@example.com");
    process.env.NODE_ENV = "test";

    const devUser = await User.findOne({ email: "devlogin.user@example.com" });
    assert(devUser, "Dev login user must exist");

    const devDevice = "otp-reg-dev-device-1";
    const devCheck = await request(app)
      .post("/auth/login-security/check")
      .set("Authorization", `Bearer test-token-${devUser.email}`)
      .set("x-device-id", devDevice)
      .set("x-test-city", "Kochi")
      .set("x-test-state", "Kerala")
      .send({});

    assert.strictEqual(devCheck.status, 200);
    assert.strictEqual(devCheck.body.status, "otp_required");
    assert.strictEqual(devCheck.body.emailSent, true);
    assert.strictEqual(devCheck.body.deliveryFailed, false);
    assert.strictEqual(brevoRequests.length, 1);
    assert.strictEqual(brevoRequests[0].headers["api-key"], "xkeysib-quoted-key-regression-001");
    assert.deepStrictEqual(brevoRequests[0].body.sender, {
      email: "security@yourtube.app",
      name: "YourTube Team",
    });
    assert.deepStrictEqual(brevoRequests[0].body.to, [{ email: "devlogin.user@example.com" }]);

    // Verify OTP, ensure reused & expired rejected, and trusted device avoids re-prompt
    const devVerify = await request(app)
      .post("/auth/otp/verify")
      .set("Authorization", `Bearer test-token-${devUser.email}`)
      .send({ challengeId: devCheck.body.challengeId, otp: devCheck.body._testOtp });
    assert.strictEqual(devVerify.status, 200);
    assert.strictEqual(devVerify.body.success, true);

    const reuseRes = await request(app)
      .post("/auth/otp/verify")
      .set("Authorization", `Bearer test-token-${devUser.email}`)
      .send({ challengeId: devCheck.body.challengeId, otp: devCheck.body._testOtp });
    assert.strictEqual(reuseRes.status, 400);

    const trustedRes = await request(app)
      .post("/auth/login-security/check")
      .set("Authorization", `Bearer test-token-${devUser.email}`)
      .set("x-device-id", devDevice)
      .set("x-test-city", "Kochi")
      .set("x-test-state", "Kerala")
      .send({});
    assert.strictEqual(trustedRes.status, 200);
    assert.strictEqual(trustedRes.body.status, "allowed");
    assert.strictEqual(brevoRequests.length, 1, "Trusted device must not send unnecessary OTP email");

    // ------------------------------------------------------------------
    // 2. Google/Firebase login prioritizes verified firebaseUser.email
    // ------------------------------------------------------------------
    console.log("👉 [2/6] Testing Google login targets verified Firebase user email...");
    const googleUser = await User.create({
      email: "stale.db.email@example.com",
      name: "Migrated User",
      channelname: "MigratedChannel",
      firebaseUid: "old-project-uid-123",
    });

    const googleCheckRecorder = mockResRecorder();
    await checkLoginSecurity(
      {
        user: googleUser,
        firebaseUser: {
          uid: "new-project-uid-456",
          email: "Verified.Google.Signin@Gmail.com",
        },
        headers: {
          "x-device-id": "google-device-001",
          "x-test-city": "Kochi",
          "x-test-state": "Kerala",
          "user-agent": "Chrome/130",
        },
        cookies: {},
        ip: "203.0.113.50",
      },
      googleCheckRecorder.res
    );

    assert.strictEqual(googleCheckRecorder.state.status, 200);
    assert.strictEqual(googleCheckRecorder.state.body.status, "otp_required");
    assert.strictEqual(googleCheckRecorder.state.body.emailSent, true);
    assert.strictEqual(brevoRequests.length, 2);
    assert.deepStrictEqual(brevoRequests[1].body.to, [
      { email: "verified.google.signin@gmail.com" },
    ]);

    // ------------------------------------------------------------------
    // 3. Duplicate concurrent login-security check does not invalidate active OTP
    // ------------------------------------------------------------------
    console.log("👉 [3/6] Testing duplicate concurrent check preserves active inbox OTP...");
    const googleVerifyOtp = googleCheckRecorder.state.body._testOtp;
    const duplicateCheckRecorder = mockResRecorder();
    await checkLoginSecurity(
      {
        user: googleUser,
        firebaseUser: {
          uid: "new-project-uid-456",
          email: "verified.google.signin@gmail.com",
        },
        headers: {
          "x-device-id": "google-device-001",
          "x-test-city": "Kochi",
          "x-test-state": "Kerala",
          "user-agent": "Chrome/130",
        },
        cookies: {},
        ip: "203.0.113.50",
      },
      duplicateCheckRecorder.res
    );

    assert.strictEqual(duplicateCheckRecorder.state.status, 200);
    assert.strictEqual(
      duplicateCheckRecorder.state.body.challengeId,
      googleCheckRecorder.state.body.challengeId,
      "Concurrent check must reuse active challenge within cooldown instead of invalidating OTP"
    );
    assert.strictEqual(brevoRequests.length, 2, "Must not double-send Brevo OTP on duplicate sync");

    // Original OTP received in email still verifies successfully
    const verifyOriginalRes = await request(app)
      .post("/auth/otp/verify")
      .set("Authorization", `Bearer test-token-${googleUser.email}`)
      .send({
        challengeId: googleCheckRecorder.state.body.challengeId,
        otp: googleVerifyOtp,
      });
    assert.strictEqual(verifyOriginalRes.status, 200);
    assert.strictEqual(verifyOriginalRes.body.success, true);

    // ------------------------------------------------------------------
    // 4. Brevo API failure does NOT falsely return 200 / emailSent=true
    // ------------------------------------------------------------------
    console.log("👉 [4/6] Testing Brevo API failure produces 503 & allows immediate resend...");
    brevoMode = "api_failure";
    const failDevice = "otp-fail-device-999";

    const brevoFailCheck = await request(app)
      .post("/auth/login-security/check")
      .set("Authorization", `Bearer test-token-${devUser.email}`)
      .set("x-device-id", failDevice)
      .set("x-test-city", "Mumbai")
      .set("x-test-state", "Maharashtra")
      .send({});

    assert.strictEqual(
      brevoFailCheck.status,
      503,
      "Failed Brevo delivery must return HTTP 503 instead of misleading 200"
    );
    assert.strictEqual(brevoFailCheck.body.status, "otp_delivery_failed");
    assert.strictEqual(brevoFailCheck.body.success, false);
    assert.strictEqual(brevoFailCheck.body.emailSent, false);
    assert.strictEqual(brevoFailCheck.body.deliveryFailed, true);
    assert.strictEqual(brevoFailCheck.body.cooldownSeconds, 0);
    assert.strictEqual(
      brevoFailCheck.body._testOtp,
      undefined,
      "Failed delivery response must not expose OTP"
    );
    assert(
      !JSON.stringify(brevoFailCheck.body).includes("xkeysib-"),
      "Response must never expose Brevo API key"
    );
    assert(brevoFailCheck.body.challengeId, "Challenge ID created for retry via Resend");

    // Device must remain blocked on protected endpoints until verified
    const blockedProtected = await request(app)
      .get("/download/status")
      .set("Authorization", `Bearer test-token-${devUser.email}`)
      .set("x-device-id", failDevice)
      .set("x-test-city", "Mumbai")
      .set("x-test-state", "Maharashtra");
    assert.strictEqual(blockedProtected.status, 403);

    // Once Brevo recovers, immediate resend succeeds (cooldown was 0 on failure)
    brevoMode = "success";
    const resendRecovered = await request(app)
      .post("/auth/otp/send")
      .set("Authorization", `Bearer test-token-${devUser.email}`)
      .send({ challengeId: brevoFailCheck.body.challengeId });
    assert.strictEqual(resendRecovered.status, 200);
    assert.strictEqual(resendRecovered.body.success, true);
    assert.strictEqual(resendRecovered.body.emailSent, true);
    assert(resendRecovered.body._testOtp);

    const verifyAfterRecover = await request(app)
      .post("/auth/otp/verify")
      .set("Authorization", `Bearer test-token-${devUser.email}`)
      .send({
        challengeId: brevoFailCheck.body.challengeId,
        otp: resendRecovered.body._testOtp,
      });
    assert.strictEqual(verifyAfterRecover.status, 200);
    assert.strictEqual(verifyAfterRecover.body.success, true);

    // ------------------------------------------------------------------
    // 5. Missing Brevo config in production returns clear non-secret error (503)
    // ------------------------------------------------------------------
    console.log("👉 [5/6] Testing missing Brevo configuration in production produces clear error...");
    delete process.env.BREVO_API_KEY;
    delete process.env.BREVO_FROM_EMAIL;
    process.env.NODE_ENV = "production";
    clearGeoCache();

    const missingConfigRec = mockResRecorder();
    await checkLoginSecurity(
      {
        user: devUser,
        headers: {
          "x-device-id": "prod-missing-brevo-device",
          "user-agent": "Chrome/130",
        },
        cookies: {},
        ip: "203.0.113.50",
      },
      missingConfigRec.res
    );

    process.env.NODE_ENV = "test";
    assert.strictEqual(missingConfigRec.state.status, 503);
    assert.strictEqual(missingConfigRec.state.body.status, "otp_delivery_failed");
    assert.strictEqual(missingConfigRec.state.body.emailSent, false);
    assert.strictEqual(missingConfigRec.state.body.deliveryFailed, true);
    assert.strictEqual(missingConfigRec.state.body.errorCode, "EMAIL_NOT_CONFIGURED");
    assert(
      missingConfigRec.state.body.message.includes("not configured"),
      "Missing Brevo config must return clear configuration error"
    );

    // ------------------------------------------------------------------
    // 6. Expired OTP challenge rejection check
    // ------------------------------------------------------------------
    console.log("👉 [6/6] Testing expired OTP challenge rejection...");
    const expiredChal = await OTPChallenge.create({
      user: devUser._id,
      challengeId: "otp-reg-expired-123",
      hashedOtp: "0".repeat(64),
      destination: devUser.email,
      expiresAt: new Date(Date.now() - 60000),
      lastSentAt: new Date(Date.now() - 120000),
    });
    const expiredRes = await request(app)
      .post("/auth/otp/verify")
      .set("Authorization", `Bearer test-token-${devUser.email}`)
      .send({ challengeId: expiredChal.challengeId, otp: "123456" });
    assert.strictEqual(expiredRes.status, 410);

    console.log("\n=======================================================================");
    console.log(" 🎉 ALL 6 OTP DELIVERY REGRESSION & RECIPIENT TESTS PASSED 100%!     ");
    console.log("=======================================================================");
  } finally {
    global.fetch = originalFetch;
    clearGeoCache();
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    if (mongoose.connection.readyState !== 0) {
      await closeDB();
    }
    if (mongod) {
      await mongod.stop();
    }
  }
}

runOtpDeliveryRegressionTests()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("❌ OTP DELIVERY REGRESSION SUITE FAILED:", err);
    process.exit(1);
  });
