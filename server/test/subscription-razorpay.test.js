import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import request from "supertest";
import assert from "assert";
import crypto from "crypto";

process.env.NODE_ENV = "test";
process.env.RAZORPAY_KEY_ID = "rzp_test_mockkey123456";
process.env.RAZORPAY_KEY_SECRET = "mock_secret_key_abcdef123456";
process.env.RAZORPAY_WEBHOOK_SECRET = "mock_webhook_secret_789";

import { app } from "../index.js";
import { connectDB, closeDB } from "../config/db.js";
import User from "../Modals/Auth.js";
import Video from "../Modals/video.js";
import Payment from "../Modals/payment.js";
import WatchTime from "../Modals/watchTime.js";
import { PLANS, getEffectivePlan } from "../config/plans.js";
import { TEST_DEVICE_ID, trustDeviceForUser, requestWithDevice } from "./fixtures/trustedDeviceFixture.js";

const trustedReq = (a) => requestWithDevice(a, TEST_DEVICE_ID);

async function runSubscriptionRazorpayTests() {
  console.log("==================================================");
  console.log(" YOURTUBE RAZORPAY SUBSCRIPTION & WATCH TEST SUITE");
  console.log("==================================================\n");

  let mongod;
  let freeUser;
  let silverUser;
  let goldUser;
  let otherUser;
  let premiumVideo;
  let standardVideo;

  try {
    // 0. Setup In-Memory Mongo
    console.log("👉 [1/14] Setting up In-Memory MongoDB & Users...");
    mongod = await MongoMemoryServer.create();
    const uri = mongod.getUri();
    process.env.DB_URL = uri;
    await connectDB(uri);

    freeUser = await User.create({
      email: "test.free@example.com",
      name: "Free Tester",
      plan: "free",
    });

    silverUser = await User.create({
      email: "test.silver@example.com",
      name: "Silver Tester",
      plan: "silver",
      planStartedAt: new Date(),
      planExpiresAt: new Date(Date.now() + 15 * 24 * 60 * 60 * 1000), // active for 15 more days
    });

    goldUser = await User.create({
      email: "test.gold@example.com",
      name: "Gold Tester",
      plan: "gold",
      planStartedAt: new Date(),
      planExpiresAt: new Date(Date.now() + 25 * 24 * 60 * 60 * 1000), // active for 25 more days
    });

    otherUser = await User.create({
      email: "test.other@example.com",
      name: "Other Tester",
      plan: "free",
    });

    await trustDeviceForUser(freeUser._id);
    await trustDeviceForUser(silverUser._id);
    await trustDeviceForUser(goldUser._id);
    await trustDeviceForUser(otherUser._id);

    standardVideo = await Video.create({
      videotitle: "Standard Tech Talk",
      filename: "standard.mp4",
      filepath: "uploads/standard.mp4",
      filetype: "video/mp4",
      filesize: "5.00MB",
      uploader: freeUser._id,
      videochanel: "TechChannel",
      isPremium: false,
    });

    premiumVideo = await Video.create({
      videotitle: "Exclusive Deep-Dive Masterclass",
      filename: "premium.mp4",
      filepath: "uploads/premium.mp4",
      filetype: "video/mp4",
      filesize: "15.00MB",
      uploader: goldUser._id,
      videochanel: "MasterChannel",
      isPremium: true,
    });

    console.log("   ✅ Users and test videos created.\n");

    // -------------------------------------------------------------
    // TEST 1: GET /plans (Public catalog)
    // -------------------------------------------------------------
    console.log("👉 [2/14] Testing Public Plans Catalog (GET /plans)...");
    const plansRes = await trustedReq(app).get("/plans");
    assert.strictEqual(plansRes.status, 200);
    assert(Array.isArray(plansRes.body.plans), "Expected plans array");
    assert.strictEqual(plansRes.body.plans.length, 4);

    const planIds = plansRes.body.plans.map((p) => p.id);
    assert(planIds.includes("free"));
    assert(planIds.includes("bronze"));
    assert(planIds.includes("silver"));
    assert(planIds.includes("gold"));
    console.log("   ✅ Catalog returns all 4 standard plans.\n");

    // -------------------------------------------------------------
    // TEST 2: Unauthenticated endpoints return 401
    // -------------------------------------------------------------
    console.log("👉 [3/14] Testing Unauthenticated Rejection (401)...");
    const unauthSub = await trustedReq(app).get("/subscription/me");
    assert.strictEqual(unauthSub.status, 401);

    const unauthOrder = await trustedReq(app)
      .post("/payment/create-order")
      .send({ planId: "bronze" });
    assert.strictEqual(unauthOrder.status, 401);

    const unauthVerify = await trustedReq(app)
      .post("/payment/verify")
      .send({ razorpay_order_id: "order_123" });
    assert.strictEqual(unauthVerify.status, 401);

    const unauthHist = await trustedReq(app).get("/payment/history");
    assert.strictEqual(unauthHist.status, 401);
    console.log("   ✅ Unauthenticated requests properly return 401.\n");

    // -------------------------------------------------------------
    // TEST 3: Server-side price enforcement on order creation
    // -------------------------------------------------------------
    console.log("👉 [4/14] Testing Server-Side Price & Currency Enforcement...");
    // Try to pass an overridden price (client tampering attempt)
    const bronzeOrderRes = await trustedReq(app)
      .post("/payment/create-order")
      .set("Authorization", `Bearer test-token-${freeUser.email}`)
      .send({ planId: "bronze", amount: 100, currency: "USD" }); // Attempt tamper

    assert.strictEqual(bronzeOrderRes.status, 200);
    assert.strictEqual(bronzeOrderRes.body.planId, "bronze");
    assert.strictEqual(bronzeOrderRes.body.amount, 1000, "Price must be strictly 1000 paise (₹10)");
    assert.strictEqual(bronzeOrderRes.body.currency, "INR", "Currency must be INR");
    assert(bronzeOrderRes.body.orderId, "Must return Razorpay orderId");

    // Verify Payment document in DB was stored with status: "created"
    const storedPayment = await Payment.findOne({ razorpayOrderId: bronzeOrderRes.body.orderId });
    assert(storedPayment, "Payment record must be created in DB");
    assert.strictEqual(storedPayment.status, "created");
    assert.strictEqual(storedPayment.amount, 1000);
    assert.strictEqual(storedPayment.user.toString(), freeUser._id.toString());
    console.log("   ✅ Tampered prices ignored; server-authoritative 1000 paise enforced.\n");

    // -------------------------------------------------------------
    // TEST 4: Invalid plan rejected (400)
    // -------------------------------------------------------------
    console.log("👉 [5/14] Testing Invalid / Non-Existent Plan (400)...");
    const badPlanRes = await trustedReq(app)
      .post("/payment/create-order")
      .set("Authorization", `Bearer test-token-${freeUser.email}`)
      .send({ planId: "super_diamond_unsupported" });
    assert.strictEqual(badPlanRes.status, 400);

    const freeOrderRes = await trustedReq(app)
      .post("/payment/create-order")
      .set("Authorization", `Bearer test-token-${freeUser.email}`)
      .send({ planId: "free" });
    assert.strictEqual(freeOrderRes.status, 400, "Cannot purchase free tier");
    console.log("   ✅ Invalid and free plan orders properly rejected.\n");

    // -------------------------------------------------------------
    // TEST 5: Active higher rank plan blocks lower plan upgrade (400)
    // -------------------------------------------------------------
    console.log("👉 [6/14] Testing Active Higher Rank Block...");
    const downgradeAttempt = await trustedReq(app)
      .post("/payment/create-order")
      .set("Authorization", `Bearer test-token-${goldUser.email}`)
      .send({ planId: "bronze" });
    assert.strictEqual(downgradeAttempt.status, 400);
    assert(downgradeAttempt.body.message.includes("higher rank plan is active"));
    console.log("   ✅ Lower plan order blocked while gold tier is active.\n");

    // -------------------------------------------------------------
    // TEST 6: Payment verification with INVALID signature rejected (400)
    // -------------------------------------------------------------
    console.log("👉 [7/14] Testing Invalid Signature Rejection (400)...");
    const fakeSigRes = await trustedReq(app)
      .post("/payment/verify")
      .set("Authorization", `Bearer test-token-${freeUser.email}`)
      .send({
        razorpay_order_id: bronzeOrderRes.body.orderId,
        razorpay_payment_id: "pay_test_bogus_123",
        razorpay_signature: "bad_signature_that_does_not_match_hmac_sha256",
      });
    assert.strictEqual(fakeSigRes.status, 400);

    const unchangedUser = await User.findById(freeUser._id);
    assert.strictEqual(unchangedUser.plan, "free", "User plan must NOT upgrade on bad signature");

    const failedPayment = await Payment.findOne({ razorpayOrderId: bronzeOrderRes.body.orderId });
    assert.strictEqual(failedPayment.status, "failed");
    console.log("   ✅ Bad signature rejected with 400 and user plan remains unchanged.\n");

    // -------------------------------------------------------------
    // TEST 7: Cross-user order verification rejected (404 / ownership)
    // -------------------------------------------------------------
    console.log("👉 [8/14] Testing Cross-User Verification Rejection...");
    // Create new order for freeUser
    const orderForUserA = await trustedReq(app)
      .post("/payment/create-order")
      .set("Authorization", `Bearer test-token-${freeUser.email}`)
      .send({ planId: "bronze" });

    // User B attempts to verify User A's order
    const crossVerifyRes = await trustedReq(app)
      .post("/payment/verify")
      .set("Authorization", `Bearer test-token-${otherUser.email}`)
      .send({
        razorpay_order_id: orderForUserA.body.orderId,
        razorpay_payment_id: "pay_test_cross_123",
        razorpay_signature: "some_signature",
      });
    assert.strictEqual(crossVerifyRes.status, 404, "User B must not be able to verify User A's order");
    console.log("   ✅ Cross-user payment verification blocked.\n");

    // -------------------------------------------------------------
    // TEST 8: Valid signature upgrades user and creates sequential invoice
    // -------------------------------------------------------------
    console.log("👉 [9/14] Testing Valid Signature Fulfills Payment & Upgrades User...");
    const secret = process.env.RAZORPAY_KEY_SECRET;
    const orderId = orderForUserA.body.orderId;
    const paymentId = "pay_test_valid_999999";
    const validSignature = crypto
      .createHmac("sha256", secret)
      .update(`${orderId}|${paymentId}`)
      .digest("hex");

    const verifySuccessRes = await trustedReq(app)
      .post("/payment/verify")
      .set("Authorization", `Bearer test-token-${freeUser.email}`)
      .send({
        razorpay_order_id: orderId,
        razorpay_payment_id: paymentId,
        razorpay_signature: validSignature,
      });

    assert.strictEqual(verifySuccessRes.status, 200);
    assert.strictEqual(verifySuccessRes.body.success, true);
    assert.strictEqual(verifySuccessRes.body.effectivePlan, "bronze");
    assert(verifySuccessRes.body.invoiceNumber, "Invoice number must be generated");
    assert(/^YT-INV-\d{8}-\d{4}$/.test(verifySuccessRes.body.invoiceNumber), "Invoice format must match YT-INV-YYYYMMDD-0001");

    // Check user record in DB
    const upgradedUser = await User.findById(freeUser._id);
    assert.strictEqual(upgradedUser.plan, "bronze");
    assert(upgradedUser.planStartedAt, "planStartedAt must be set");
    assert(upgradedUser.planExpiresAt, "planExpiresAt must be set");

    // Expiry should be approx 30 days from now
    const daysDiff = Math.round((new Date(upgradedUser.planExpiresAt) - new Date()) / (24 * 60 * 60 * 1000));
    assert(daysDiff >= 29 && daysDiff <= 31, `Expected ~30 days, got ${daysDiff}`);
    console.log("   ✅ Valid signature verified: User upgraded to Bronze with valid sequential invoice.\n");

    // -------------------------------------------------------------
    // TEST 9: Idempotency (Repeat verify does not duplicate or re-extend)
    // -------------------------------------------------------------
    console.log("👉 [10/14] Testing Payment Fulfill Idempotency...");
    const expiryBeforeSecondVerify = upgradedUser.planExpiresAt.getTime();

    const secondVerifyRes = await trustedReq(app)
      .post("/payment/verify")
      .set("Authorization", `Bearer test-token-${freeUser.email}`)
      .send({
        razorpay_order_id: orderId,
        razorpay_payment_id: paymentId,
        razorpay_signature: validSignature,
      });

    assert.strictEqual(secondVerifyRes.status, 200);
    assert.strictEqual(secondVerifyRes.body.success, true);

    const userAfterSecondVerify = await User.findById(freeUser._id);
    assert.strictEqual(
      userAfterSecondVerify.planExpiresAt.getTime(),
      expiryBeforeSecondVerify,
      "Expiry date must NOT double-extend on idempotent retry"
    );
    console.log("   ✅ Second verification call is strictly idempotent.\n");

    // -------------------------------------------------------------
    // TEST 10: Renewal extends from existing expiry (+30 days)
    // -------------------------------------------------------------
    console.log("👉 [11/14] Testing Renewal Stacking (+30 Days from Current Expiry)...");
    // silverUser currently expires in 15 days
    const currentSilverExpiry = silverUser.planExpiresAt.getTime();

    const silverRenewalOrder = await trustedReq(app)
      .post("/payment/create-order")
      .set("Authorization", `Bearer test-token-${silverUser.email}`)
      .send({ planId: "silver" });

    assert.strictEqual(silverRenewalOrder.status, 200);
    assert.strictEqual(silverRenewalOrder.body.amount, 5000);

    const renewalPayId = "pay_test_silver_renewal_888";
    const renewalSig = crypto
      .createHmac("sha256", secret)
      .update(`${silverRenewalOrder.body.orderId}|${renewalPayId}`)
      .digest("hex");

    const renewalVerify = await trustedReq(app)
      .post("/payment/verify")
      .set("Authorization", `Bearer test-token-${silverUser.email}`)
      .send({
        razorpay_order_id: silverRenewalOrder.body.orderId,
        razorpay_payment_id: renewalPayId,
        razorpay_signature: renewalSig,
      });

    assert.strictEqual(renewalVerify.status, 200);

    const renewedSilverUser = await User.findById(silverUser._id);
    const renewedExpiry = renewedSilverUser.planExpiresAt.getTime();

    // Check difference: should be exactly 30 days added to previous expiry
    const addedDays = Math.round((renewedExpiry - currentSilverExpiry) / (24 * 60 * 60 * 1000));
    assert.strictEqual(addedDays, 30, `Expected +30 days added to existing expiry, got ${addedDays}`);
    console.log("   ✅ Renewal correctly appended +30 days to existing active expiration.\n");

    // -------------------------------------------------------------
    // TEST 11: Webhook HMAC signature verification
    // -------------------------------------------------------------
    console.log("👉 [12/14] Testing Razorpay Webhook Raw Buffer HMAC Signature...");
    // Create new order for otherUser (Gold upgrade)
    const goldOrder = await trustedReq(app)
      .post("/payment/create-order")
      .set("Authorization", `Bearer test-token-${otherUser.email}`)
      .send({ planId: "gold" });

    const goldPaymentEntityId = "pay_test_webhook_gold_111";
    const webhookPayload = JSON.stringify({
      event: "payment.captured",
      payload: {
        payment: {
          entity: {
            id: goldPaymentEntityId,
            order_id: goldOrder.body.orderId,
            amount: 10000,
            status: "captured",
            method: "upi",
          },
        },
      },
    });

    const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;
    const validWebhookSig = crypto
      .createHmac("sha256", webhookSecret)
      .update(Buffer.from(webhookPayload, "utf8"))
      .digest("hex");

    // 11a: Bad webhook signature fails
    const badWebhookRes = await trustedReq(app)
      .post("/payment/webhook")
      .set("Content-Type", "application/json")
      .set("x-razorpay-signature", "invalid_webhook_signature")
      .send(webhookPayload);
    assert.strictEqual(badWebhookRes.status, 400);

    // 11b: Valid webhook signature succeeds and fulfills
    const validWebhookRes = await trustedReq(app)
      .post("/payment/webhook")
      .set("Content-Type", "application/json")
      .set("x-razorpay-signature", validWebhookSig)
      .send(webhookPayload);
    assert.strictEqual(validWebhookRes.status, 200);

    const upgradedViaWebhookUser = await User.findById(otherUser._id);
    assert.strictEqual(upgradedViaWebhookUser.plan, "gold");
    console.log("   ✅ Webhook verified with raw body HMAC and fulfilled payment.\n");

    // -------------------------------------------------------------
    // TEST 12: Invoice PDF download owner-only authorization
    // -------------------------------------------------------------
    console.log("👉 [13/14] Testing Owner-Only PDF Invoice Download...");
    const userAPayment = await Payment.findOne({ razorpayOrderId: orderForUserA.body.orderId, status: "paid" });
    assert(userAPayment, "Expected paid payment record");

    // Non-owner attempts to download User A's invoice -> Must return 403
    const forbiddenPdf = await trustedReq(app)
      .get(`/payment/invoice/${userAPayment._id}`)
      .set("Authorization", `Bearer test-token-${silverUser.email}`);
    assert.strictEqual(forbiddenPdf.status, 403, "Non-owner should receive 403 Forbidden");

    // Owner downloads invoice -> Must return 200 and application/pdf
    const ownerPdf = await trustedReq(app)
      .get(`/payment/invoice/${userAPayment._id}`)
      .set("Authorization", `Bearer test-token-${freeUser.email}`);
    assert.strictEqual(ownerPdf.status, 200);
    assert(ownerPdf.headers["content-type"].includes("application/pdf"));
    assert(ownerPdf.body && ownerPdf.body.length > 500, "PDF buffer must contain content");
    assert(ownerPdf.body.slice(0, 4).toString() === "%PDF", "PDF must start with %PDF magic bytes");
    console.log("   ✅ PDF generation & authorization verified (owner-only, valid %PDF bytes).\n");

    // -------------------------------------------------------------
    // TEST 13: Watch Heartbeat Plan Enforcement (Standard vs Premium)
    // -------------------------------------------------------------
    console.log("👉 [14/14] Testing Watch Limit Heartbeat (Free vs Gold)...");
    const freshFreeUser = await User.create({
      email: "fresh.free.watcher@example.com",
      name: "Fresh Free Watcher",
      plan: "free",
    });
    await trustDeviceForUser(freshFreeUser._id);

    // Standard video: free user can watch with no limits
    const stdHeartbeat = await trustedReq(app)
      .post(`/video/${standardVideo._id}/watch-heartbeat`)
      .set("Authorization", `Bearer test-token-${freshFreeUser.email}`)
      .send({ seconds: 10 });
    assert.strictEqual(stdHeartbeat.status, 200);
    assert.strictEqual(stdHeartbeat.body.isPremium, false);
    assert.strictEqual(stdHeartbeat.body.allowed, true);

    // Premium video: Free user watches beyond limit (300 seconds = 5 mins)
    // Create pre-existing watch time of 295 seconds
    await WatchTime.create({
      user: freshFreeUser._id,
      video: premiumVideo._id,
      watchedSeconds: 295,
      lastWatchedAt: new Date(),
    });

    // Send 10s heartbeat -> total watched becomes 305s > 300s limit -> allowed: false
    const limitHeartbeat = await trustedReq(app)
      .post(`/video/${premiumVideo._id}/watch-heartbeat`)
      .set("Authorization", `Bearer test-token-${freshFreeUser.email}`)
      .send({ seconds: 10 });
    assert.strictEqual(limitHeartbeat.status, 200);
    assert.strictEqual(limitHeartbeat.body.isPremium, true);
    assert.strictEqual(limitHeartbeat.body.allowed, false, "Must block playback when limit exceeded");
    assert.strictEqual(limitHeartbeat.body.limitSeconds, 300);

    // Gold user watches same premium video -> unlimited (allowed: true, limitSeconds: null)
    const goldHeartbeat = await trustedReq(app)
      .post(`/video/${premiumVideo._id}/watch-heartbeat`)
      .set("Authorization", `Bearer test-token-${goldUser.email}`)
      .send({ seconds: 30 });
    assert.strictEqual(goldHeartbeat.status, 200);
    assert.strictEqual(goldHeartbeat.body.isPremium, true);
    assert.strictEqual(goldHeartbeat.body.allowed, true);
    assert.strictEqual(goldHeartbeat.body.limitSeconds, null);
    console.log("   ✅ Watch heartbeat strictly enforces plan limits on premium videos.\n");

    console.log("==================================================");
    console.log("🎉 ALL 14 RAZORPAY & SUBSCRIPTION TESTS PASSED!    ");
    console.log("==================================================");
  } finally {
    await closeDB();
    if (mongod) {
      await mongod.stop();
    }
  }
}

runSubscriptionRazorpayTests().catch((err) => {
  console.error("❌ Subscription & Razorpay Test Suite Failed:", err);
  process.exit(1);
});
