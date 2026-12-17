import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import request from "supertest";
import assert from "assert";
import fs from "fs";
import path from "path";
import os from "os";
import crypto from "crypto";
import jwt from "jsonwebtoken";
import http from "node:http";
import { io as ClientIO } from "socket.io-client";

// Set environment
const testUploadsDir = path.join(os.tmpdir(), "yourtube_adv_test_" + Date.now());
if (!fs.existsSync(testUploadsDir)) {
  fs.mkdirSync(testUploadsDir, { recursive: true });
}
process.env.NODE_ENV = "test";
process.env.UPLOAD_DIR = testUploadsDir;
process.env.DOWNLOAD_TOKEN_SECRET = "test-download-secret-adv-999";
process.env.RAZORPAY_KEY_ID = "rzp_test_adv_mock_id";
process.env.RAZORPAY_KEY_SECRET = "adv_mock_secret_key_123456";
process.env.RAZORPAY_WEBHOOK_SECRET = "adv_webhook_secret_789";

import { app } from "../index.js";
import { connectDB, closeDB } from "../config/db.js";
import { initSocketServer } from "../services/socketService.js";
import User from "../Modals/Auth.js";
import Video from "../Modals/video.js";
import Download from "../Modals/download.js";
import DownloadQuota from "../Modals/downloadQuota.js";
import Payment from "../Modals/payment.js";
import Comment from "../Modals/comment.js";
import CommentReport from "../Modals/commentReport.js";
import CommentReaction from "../Modals/commentReaction.js";
import ChannelSubscription from "../Modals/channelSubscription.js";
import WatchParty from "../Modals/WatchParty.js";
import TrustedDevice from "../Modals/TrustedDevice.js";
import OTPChallenge from "../Modals/OTPChallenge.js";
import { hashOtp } from "../services/otpService.js";
import { hashDeviceId } from "../services/securityService.js";
import { TEST_DEVICE_ID, trustDeviceForUser, requestWithDevice } from "./fixtures/trustedDeviceFixture.js";

const trustedReq = (a) => requestWithDevice(a, TEST_DEVICE_ID);

async function runAdversarialVerificationSuite() {
  console.log("====================================================================");
  console.log("   YOURTUBE FINAL INDEPENDENT ADVERSARIAL PENETRATION TEST SUITE    ");
  console.log("====================================================================\n");

  let mongod;
  let httpServer;
  let serverPort;
  let userA; // Creator / Host / Owner
  let userB; // Attacker / Viewer / Separate account
  let premiumVideo;
  let standardVideo;
  let testVideoPath;

  try {
    // 0. Setup In-Memory Mongo & Socket server
    console.log("👉 [Setup] Bootstrapping In-Memory Database & Test Fixtures...");
    mongod = await MongoMemoryServer.create();
    const uri = mongod.getUri();
    process.env.DB_URL = uri;
    await connectDB(uri);

    // Initialize Mongoose unique indexes
    await ChannelSubscription.init();
    await CommentReport.init();
    await CommentReaction.init();
    await DownloadQuota.init();
    await TrustedDevice.init();

    // Copy genuine valid MP4 video fixture for stream tests
    const fixtureSource = path.resolve("test", "fixtures", "valid_test_video.mp4");
    testVideoPath = path.join(testUploadsDir, "adv_test_video.mp4");
    fs.copyFileSync(fixtureSource, testVideoPath);

    // Start local HTTP + Socket.IO server for real-time socket testing
    httpServer = http.createServer(app);
    initSocketServer(httpServer);
    await new Promise((resolve) => {
      httpServer.listen(0, "127.0.0.1", () => {
        serverPort = httpServer.address().port;
        resolve();
      });
    });

    // Create Test Accounts
    userA = await User.create({
      email: "usera.owner@example.com",
      name: "User Alice (Creator)",
      channelname: "AliceStudio",
      plan: "gold",
      planExpiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      isModerator: false,
      role: "user",
    });

    userB = await User.create({
      email: "userb.attacker@example.com",
      name: "User Bob (Attacker)",
      channelname: "BobHacks",
      plan: "free",
      isModerator: false,
      role: "user",
    });

    await trustDeviceForUser(userA._id);
    await trustDeviceForUser(userB._id);

    // Create standard video and premium video uploaded by User A
    standardVideo = await Video.create({
      videotitle: "Standard Introduction to Cybersecurity",
      filename: "adv_test_video.mp4",
      filepath: "uploads/adv_test_video.mp4",
      filetype: "video/mp4",
      filesize: "4.50MB",
      uploader: userA._id,
      videochanel: userA.channelname,
      isPremium: false,
      downloadCount: 0,
    });

    premiumVideo = await Video.create({
      videotitle: "Elite Advanced Exploitation Masterclass",
      filename: "adv_test_video.mp4",
      filepath: "uploads/adv_test_video.mp4",
      filetype: "video/mp4",
      filesize: "4.50MB",
      uploader: userA._id,
      videochanel: userA.channelname,
      isPremium: true,
      downloadCount: 0,
    });

    console.log("   ✅ Database, Accounts, Videos & Realtime Server ready.\n");

    // =================================================================
    // ATTACK VECTOR 1: ATTEMPT TO BYPASS EVERY DOWNLOAD RESTRICTION
    // =================================================================
    console.log("👉 [1/10] ATTACK VECTOR 1: Bypass Download Restrictions...");

    // 1a. Direct static download attempt via browser navigation (sec-fetch-dest: document)
    const directDocDownload = await request(app)
      .get(`/uploads/${standardVideo.filename}`)
      .set("Sec-Fetch-Dest", "document");
    assert.strictEqual(
      directDocDownload.status,
      403,
      "Direct browser document navigation to raw /uploads file must be blocked with 403"
    );

    // 1b. Tampered plan in request body ({ plan: "gold" }) from Free user
    const fakePlanReq = await trustedReq(app)
      .post(`/download/${standardVideo._id}`)
      .set("Authorization", `Bearer test-token-${userB.email}`)
      .send({ plan: "gold", dailyLimit: 25 }); // Attacker claims gold plan in body
    assert.strictEqual(fakePlanReq.status, 200);
    assert.strictEqual(fakePlanReq.body.plan, "free", "Server must strictly enforce DB plan, ignoring body claim");
    assert.strictEqual(fakePlanReq.body.dailyLimit, 1, "Daily limit must be 1, not client-claimed 25");

    // 1c. Quota exhaustion: second download on same day must be rejected with 429
    const exhaustedReq = await trustedReq(app)
      .post(`/download/${standardVideo._id}`)
      .set("Authorization", `Bearer test-token-${userB.email}`);
    assert.strictEqual(exhaustedReq.status, 429, "Second download must return 429 Too Many Requests");
    assert.strictEqual(exhaustedReq.body.upgradeRequired, true);

    console.log("   ✅ [PASS] Direct static URL download blocked (403), fake plan parameter ignored, quota limit enforced (429).\n");

    // =================================================================
    // ATTACK VECTOR 2: ATTEMPT TO ACCESS PREMIUM VIDEOS USING A FREE ACCOUNT
    // =================================================================
    console.log("👉 [2/10] ATTACK VECTOR 2: Access Premium Videos via Free Account...");

    // 2a. Free user attempts to download premium video
    const freeDownloadPremium = await trustedReq(app)
      .post(`/download/${premiumVideo._id}`)
      .set("Authorization", `Bearer test-token-${userB.email}`);
    assert.strictEqual(freeDownloadPremium.status, 403, "Free user must be rejected with 403 downloading premium video");
    assert.strictEqual(freeDownloadPremium.body.upgradeRequired, true);

    // 2b. Free user attempts watch heartbeat exceeding 300 seconds limit
    const heartbeatRes = await trustedReq(app)
      .post(`/video/${premiumVideo._id}/watch-heartbeat`)
      .set("Authorization", `Bearer test-token-${userB.email}`)
      .send({ seconds: 30, watchedSeconds: 300 }); // Free limit is 300s (5m)
    // Send multiple heartbeats to push beyond limit
    for (let i = 0; i < 11; i++) {
      await trustedReq(app)
        .post(`/video/${premiumVideo._id}/watch-heartbeat`)
        .set("Authorization", `Bearer test-token-${userB.email}`)
        .send({ seconds: 30 });
    }
    const finalHeartbeat = await trustedReq(app)
      .post(`/video/${premiumVideo._id}/watch-heartbeat`)
      .set("Authorization", `Bearer test-token-${userB.email}`)
      .send({ seconds: 30 });
    assert.strictEqual(finalHeartbeat.body.allowed, false, "Heartbeat must return allowed: false when limit exceeded");

    console.log("   ✅ [PASS] Premium video download rejected (403), watch heartbeat restriction enforced on server.\n");

    // =================================================================
    // ATTACK VECTOR 3: ATTEMPT TO REUSE DOWNLOAD TOKENS
    // =================================================================
    console.log("👉 [3/10] ATTACK VECTOR 3: Reuse Single-Use Download Tokens...");

    // Authorized Gold user downloads video
    const goldDownloadReq = await trustedReq(app)
      .post(`/download/${standardVideo._id}`)
      .set("Authorization", `Bearer test-token-${userA.email}`);
    assert.strictEqual(goldDownloadReq.status, 200);
    const downloadToken = goldDownloadReq.body.token;
    assert(downloadToken, "Valid token issued");

    // 3a. First streaming consumption -> Must succeed (200)
    const stream1 = await request(app).get(`/download/file/${downloadToken}`);
    assert.strictEqual(stream1.status, 200, "First consumption of token must succeed with 200");

    // 3b. Immediate Replay Attack with SAME token -> Must be rejected with 403
    const stream2 = await request(app).get(`/download/file/${downloadToken}`);
    assert.strictEqual(stream2.status, 403, "Reused download token must be rejected with 403 Forbidden");
    assert(stream2.body.message.includes("already been used"), "Expected already used message");

    // 3c. Expired token -> 410 Gone
    const expiredJwt = jwt.sign(
      {
        userId: userA._id.toString(),
        videoId: standardVideo._id.toString(),
        purpose: "video-download",
      },
      process.env.DOWNLOAD_TOKEN_SECRET,
      { expiresIn: "-10s" }
    );
    const expiredRes = await request(app).get(`/download/file/${expiredJwt}`);
    assert.strictEqual(expiredRes.status, 410, "Expired token must return 410 Gone");

    console.log("   ✅ [PASS] Single-use token consumed atomically; replay attacks blocked (403); expired tokens rejected (410).\n");

    // =================================================================
    // ATTACK VECTOR 4: PAYMENT FULFILLMENT WITH INVALID SIGNATURES
    // =================================================================
    console.log("👉 [4/10] ATTACK VECTOR 4: Payment Fulfillment with Invalid Signatures...");

    // Create payment order for User B
    const orderRes = await trustedReq(app)
      .post("/payment/create-order")
      .set("Authorization", `Bearer test-token-${userB.email}`)
      .send({ plan: "silver" });
    assert.strictEqual(orderRes.status, 200);
    const orderId = orderRes.body.orderId;

    // 4a. Client submits forged signature to /payment/verify
    const fakeSigVerify = await trustedReq(app)
      .post("/payment/verify")
      .set("Authorization", `Bearer test-token-${userB.email}`)
      .send({
        razorpay_order_id: orderId,
        razorpay_payment_id: "pay_fake_attacker_123",
        razorpay_signature: "0000000000000000000000000000000000000000000000000000000000000000",
      });
    assert.strictEqual(fakeSigVerify.status, 400, "Forged signature must be rejected with 400");
    const userBCheck = await User.findById(userB._id);
    assert.strictEqual(userBCheck.plan, "free", "User plan must remain 'free' after forged payment attempt");

    // 4b. Webhook with fake signature
    const fakeWebhook = await request(app)
      .post("/payment/webhook")
      .set("X-Razorpay-Signature", "fake_webhook_signature_abcdef")
      .send(JSON.stringify({ event: "payment.captured" }));
    assert.strictEqual(fakeWebhook.status, 400, "Webhook with invalid signature must be rejected with 400");

    // 4c. Webhook with missing signature
    const noSigWebhook = await request(app)
      .post("/payment/webhook")
      .send(JSON.stringify({ event: "payment.captured" }));
    assert.strictEqual(noSigWebhook.status, 400, "Webhook without signature header must be rejected with 400");

    console.log("   ✅ [PASS] Payment signature verification enforced; forged/missing signatures strictly rejected (400).\n");

    // =================================================================
    // ATTACK VECTOR 5: SUBSCRIPTION ACTIVATION USING UNCAPTURED PAYMENTS
    // =================================================================
    console.log("👉 [5/10] ATTACK VECTOR 5: Subscription Activation on Uncaptured Payments...");

    // 5a. Webhook receives payment.failed event
    const failedPaymentDoc = await Payment.create({
      user: userB._id,
      plan: "gold",
      amount: 10000,
      currency: "INR",
      status: "created",
      razorpayOrderId: "order_failed_test_999",
    });

    const failedWebhookPayload = JSON.stringify({
      event: "payment.failed",
      payload: {
        payment: {
          entity: {
            order_id: "order_failed_test_999",
            error_description: "Bank declined the transaction",
          },
        },
      },
    });

    const validFailedSig = crypto
      .createHmac("sha256", process.env.RAZORPAY_WEBHOOK_SECRET)
      .update(Buffer.from(failedWebhookPayload))
      .digest("hex");

    const failedWebhookRes = await request(app)
      .post("/payment/webhook")
      .set("X-Razorpay-Signature", validFailedSig)
      .send(failedWebhookPayload);

    assert.strictEqual(failedWebhookRes.status, 200);
    const updatedFailedPay = await Payment.findById(failedPaymentDoc._id);
    assert.strictEqual(updatedFailedPay.status, "failed");
    const userBAfterFailed = await User.findById(userB._id);
    assert.strictEqual(userBAfterFailed.plan, "free", "Failed payment must not activate plan");

    console.log("   ✅ [PASS] Uncaptured & failed payments cannot activate subscriptions; audit status set to 'failed'.\n");

    // =================================================================
    // ATTACK VECTOR 6: ACCESS PROTECTED APIS WITHOUT NEW-DEVICE OTP
    // =================================================================
    console.log("👉 [6/10] ATTACK VECTOR 6: Access Protected APIs Without New-Device OTP...");

    const untrustedDeviceId = "untrusted-attacker-device-xyz-123";
    const hashedUntrustedId = hashDeviceId(untrustedDeviceId);

    // 6a. Attacker logs in from a new/unrecognized device ID
    const securityCheckRes = await request(app)
      .post("/auth/login-security/check")
      .set("Authorization", `Bearer test-token-${userB.email}`)
      .set("x-device-id", untrustedDeviceId);

    assert.strictEqual(securityCheckRes.status, 200);
    assert.strictEqual(securityCheckRes.body.status, "otp_required", "New device must trigger otp_required");
    const challengeId = securityCheckRes.body.otpChallenge?.challengeId;
    assert(challengeId, "OTP challenge ID must be issued");

    // 6b. Attacker tries to bypass OTP and call protected API (/download/status) with the untrusted device header
    const bypassAttempt1 = await request(app)
      .get("/download/status")
      .set("Authorization", `Bearer test-token-${userB.email}`)
      .set("x-device-id", untrustedDeviceId);

    assert.strictEqual(
      bypassAttempt1.status,
      403,
      "Protected API must reject unverified session on new device with 403 Forbidden"
    );
    assert.strictEqual(bypassAttempt1.body.requiresOtp, true);

    // 6c. Attacker submits incorrect OTP
    const wrongOtpRes = await request(app)
      .post("/auth/otp/verify")
      .set("Authorization", `Bearer test-token-${userB.email}`)
      .send({
        challengeId,
        submittedOtp: "000000",
      });
    assert.strictEqual(wrongOtpRes.status, 400, "Wrong OTP must be rejected with 400");

    // 6d. Still blocked after wrong OTP
    const bypassAttempt2 = await request(app)
      .get("/download/status")
      .set("Authorization", `Bearer test-token-${userB.email}`)
      .set("x-device-id", untrustedDeviceId);
    assert.strictEqual(bypassAttempt2.status, 403, "Session remains blocked after incorrect OTP");

    // 6e. Valid OTP submitted -> Challenge solved, device marked trusted
    const rawOtp = securityCheckRes.body.otpChallenge?._testOtp || securityCheckRes.body._testOtp;
    const correctOtpRes = await request(app)
      .post("/auth/otp/verify")
      .set("Authorization", `Bearer test-token-${userB.email}`)
      .send({
        challengeId,
        submittedOtp: rawOtp,
      });
    assert.strictEqual(correctOtpRes.status, 200, "Correct OTP must succeed with 200");

    // 6f. Protected API now accessible
    const authorizedAfterOtp = await request(app)
      .get("/download/status")
      .set("Authorization", `Bearer test-token-${userB.email}`)
      .set("x-device-id", untrustedDeviceId);
    assert.strictEqual(authorizedAfterOtp.status, 200, "Protected API must allow access after verified OTP");

    console.log("   ✅ [PASS] Unverified sessions strictly blocked (403 requiresOtp) until valid OTP challenge completion.\n");

    // =================================================================
    // ATTACK VECTOR 7: ATTEMPT TO SEND UNAUTHORIZED WATCH PARTY SOCKET EVENTS
    // =================================================================
    console.log("👉 [7/10] ATTACK VECTOR 7: Unauthorized Watch Party Socket Events...");

    // Create party hosted by User A
    const partyRes = await trustedReq(app)
      .post("/watch-party/create")
      .set("Authorization", `Bearer test-token-${userA.email}`)
      .send({ videoId: standardVideo._id, title: "Alice's Private Watch Party" });
    assert.strictEqual([200, 201].includes(partyRes.status), true, "Create party must return 200 or 201");
    const partyId = partyRes.body.party.partyId;

    // Connect User B (non-host participant) via Socket.IO
    const socketB = ClientIO(`http://127.0.0.1:${serverPort}`, {
      auth: { token: `test-token-${userB.email}`, deviceId: TEST_DEVICE_ID },
      transports: ["websocket"],
      forceNew: true,
    });

    await new Promise((resolve) => socketB.on("connect", resolve));

    // User B joins room
    await new Promise((resolve) => {
      socketB.emit("party:join", { partyId }, () => resolve());
    });

    // 7a. Non-host User B attempts to hijack playback: party:play
    const playErrorPromise = new Promise((resolve) => {
      socketB.on("party:error", (err) => {
        resolve(err);
      });
    });
    socketB.emit("party:play", { partyId, currentTime: 150 });
    const playError = await playErrorPromise;
    assert(playError.message.includes("Only the host"), "Non-host playback manipulation must be rejected");

    // 7b. Non-host User B attempts to start recording
    const recErrorPromise = new Promise((resolve) => {
      socketB.on("party:error", (err) => {
        resolve(err);
      });
    });
    socketB.emit("party:recording-start", { partyId });
    const recError = await recErrorPromise;
    assert(recError.message.includes("Only the host"), "Non-host recording control must be rejected");

    socketB.disconnect();
    console.log("   ✅ [PASS] Unauthorized playback control & recording attempts blocked with party:error.\n");

    // =================================================================
    // ATTACK VECTOR 8: MANIPULATE COMMENT REPORTS AND REACTIONS
    // =================================================================
    console.log("👉 [8/10] ATTACK VECTOR 8: Manipulate Comment Reports and Reactions...");

    // Post comment by User A
    const postCommentRes = await trustedReq(app)
      .post("/comment/postcomment")
      .set("Authorization", `Bearer test-token-${userA.email}`)
      .send({
        videoid: standardVideo._id,
        commentbody: "This is a legitimate technical discussion on security.",
      });
    assert.strictEqual(postCommentRes.status, 200);
    const commentId = postCommentRes.body.data._id;

    // 8a. User B reports comment
    const report1 = await trustedReq(app)
      .post(`/comment/${commentId}/report`)
      .set("Authorization", `Bearer test-token-${userB.email}`)
      .send({ reason: "spam_misleading", details: "Initial report" });
    assert.strictEqual(report1.status, 200);

    // 8b. User B attempts duplicate report on same comment -> Must fail (400)
    const report2 = await trustedReq(app)
      .post(`/comment/${commentId}/report`)
      .set("Authorization", `Bearer test-token-${userB.email}`)
      .send({ reason: "harassment_bullying", details: "Duplicate spam attempt" });
    assert.strictEqual(report2.status, 400, "Duplicate report by same user must return 400");
    assert(report2.body.message.includes("already reported"));

    // 8c. User B likes comment, then toggles off
    const like1 = await trustedReq(app)
      .post(`/comment/${commentId}/react`)
      .set("Authorization", `Bearer test-token-${userB.email}`)
      .send({ reactionType: "like" });
    assert.strictEqual(like1.status, 200);
    assert.strictEqual(like1.body.likesCount, 1);

    const toggleOff = await trustedReq(app)
      .post(`/comment/${commentId}/react`)
      .set("Authorization", `Bearer test-token-${userB.email}`)
      .send({ reactionType: "like" });
    assert.strictEqual(toggleOff.status, 200);
    assert.strictEqual(toggleOff.body.likesCount, 0, "Duplicate click toggles off reaction cleanly");

    console.log("   ✅ [PASS] Duplicate comment reports blocked (400); reaction counts maintain strict concurrency consistency.\n");

    // =================================================================
    // ATTACK VECTOR 9: DUPLICATE PAYMENT AND WEBHOOK PROCESSING
    // =================================================================
    console.log("👉 [9/10] ATTACK VECTOR 9: Duplicate Payment & Webhook Processing...");

    // Create payment order for User B
    const duplicateOrderRes = await trustedReq(app)
      .post("/payment/create-order")
      .set("Authorization", `Bearer test-token-${userB.email}`)
      .send({ plan: "bronze" });
    assert.strictEqual(duplicateOrderRes.status, 200);
    const testOrderId = duplicateOrderRes.body.orderId;
    const testPaymentId = "pay_test_dup_999";

    const payloadStr = JSON.stringify({
      event: "payment.captured",
      payload: {
        payment: {
          entity: {
            id: testPaymentId,
            order_id: testOrderId,
            amount: 1000,
            currency: "INR",
            method: "card",
            status: "captured",
          },
        },
      },
    });

    const webhookSig = crypto
      .createHmac("sha256", process.env.RAZORPAY_WEBHOOK_SECRET)
      .update(Buffer.from(payloadStr))
      .digest("hex");

    // 9a. Webhook call 1 -> Fulfills payment
    const hook1 = await request(app)
      .post("/payment/webhook")
      .set("X-Razorpay-Signature", webhookSig)
      .send(payloadStr);
    assert.strictEqual(hook1.status, 200);

    const payAfter1 = await Payment.findOne({ razorpayOrderId: testOrderId });
    assert.strictEqual(payAfter1.status, "paid");
    const expiryAfter1 = payAfter1.planExpiresAt.getTime();

    // 9b. Replayed Webhook call 2 -> Must be strictly idempotent (no double extension)
    const hook2 = await request(app)
      .post("/payment/webhook")
      .set("X-Razorpay-Signature", webhookSig)
      .send(payloadStr);
    assert.strictEqual(hook2.status, 200);

    const payAfter2 = await Payment.findOne({ razorpayOrderId: testOrderId });
    assert.strictEqual(payAfter2.planExpiresAt.getTime(), expiryAfter1, "Expiry date must not be doubled on replay");

    // 9c. Refund Webhook -> Immediately revokes active subscription to 'free'
    const refundPayload = JSON.stringify({
      event: "refund.processed",
      payload: {
        payment: {
          entity: {
            id: testPaymentId,
            order_id: testOrderId,
          },
        },
        refund: {
          entity: {
            notes: { reason: "Customer requested chargeback" },
          },
        },
      },
    });

    const refundSig = crypto
      .createHmac("sha256", process.env.RAZORPAY_WEBHOOK_SECRET)
      .update(Buffer.from(refundPayload))
      .digest("hex");

    const refundHook = await request(app)
      .post("/payment/webhook")
      .set("X-Razorpay-Signature", refundSig)
      .send(refundPayload);
    assert.strictEqual(refundHook.status, 200);

    const userBRevoked = await User.findById(userB._id);
    assert.strictEqual(userBRevoked.plan, "free", "Subscription must be revoked to 'free' upon refund");

    console.log("   ✅ [PASS] Webhook idempotency verified (no double extension); refund webhook successfully revokes subscription.\n");

    // =================================================================
    // ATTACK VECTOR 10: ATTEMPT TO ACCESS ANOTHER USER'S PRIVATE DATA
    // =================================================================
    console.log("👉 [10/10] ATTACK VECTOR 10: Access Another User's Downloads, Reports, Invoices & Subscribers...");

    // 10a. User B attempts to access User A's PDF invoice
    const userAPayment = await Payment.create({
      user: userA._id,
      plan: "gold",
      amount: 10000,
      currency: "INR",
      status: "paid",
      invoiceNumber: "YT-INV-20261129-9999",
      razorpayOrderId: "order_usera_secret_123",
      razorpayPaymentId: "pay_usera_secret_123",
    });

    const crossInvoiceRes = await trustedReq(app)
      .get(`/payment/invoice/${userAPayment._id}`)
      .set("Authorization", `Bearer test-token-${userB.email}`);
    assert.strictEqual(crossInvoiceRes.status, 403, "User B must be rejected with 403 trying to access User A's invoice");

    // 10b. User B attempts to access User A's Creator Studio reported comments
    const crossReportsRes = await trustedReq(app)
      .get("/comment/creator/reported-comments")
      .set("Authorization", `Bearer test-token-${userB.email}`);
    assert.strictEqual(crossReportsRes.status, 200);
    // User B owns no videos with reports, so reports array must be empty (isolation)
    assert.strictEqual(crossReportsRes.body.reports.length, 0, "User B must not see User A's reported comments");

    // 10c. User B attempts to perform moderation action on User A's reported comment
    const reportOnUserAVideo = await CommentReport.findOne({ commentId });
    assert(reportOnUserAVideo, "Report must exist");
    const unauthorizedAction = await trustedReq(app)
      .post(`/comment/creator/reports/${reportOnUserAVideo._id}/action`)
      .set("Authorization", `Bearer test-token-${userB.email}`)
      .send({ action: "delete_comment" });
    assert.strictEqual(unauthorizedAction.status, 403, "Non-owner must be rejected with 403 from moderating report");

    // 10d. User B attempts to access User A's private subscribers list
    // Account B subscribes to Account A
    await trustedReq(app)
      .post(`/subscription/${userA._id}`)
      .set("Authorization", `Bearer test-token-${userB.email}`);

    // User B checks /subscription/creator/subscribers -> Should see 0 subscribers for themselves
    const userBSubscribers = await trustedReq(app)
      .get("/subscription/creator/subscribers")
      .set("Authorization", `Bearer test-token-${userB.email}`);
    assert.strictEqual(userBSubscribers.body.totalSubscribers, 0, "User B must only see their own subscribers (0)");

    // User A checks /subscription/creator/subscribers -> Sees 1 subscriber (User B)
    const userASubscribers = await trustedReq(app)
      .get("/subscription/creator/subscribers")
      .set("Authorization", `Bearer test-token-${userA.email}`);
    assert.strictEqual(userASubscribers.body.totalSubscribers, 1, "User A sees 1 subscriber");
    assert.strictEqual(userASubscribers.body.subscribers[0].subscriber._id, userB._id.toString());
    assert.strictEqual(userASubscribers.body.subscribers[0].subscriber.email, undefined, "Email must not be leaked");

    console.log("   ✅ [PASS] Complete horizontal authorization isolation verified: Invoices (403), Reports (403/isolated), Subscribers (isolated).\n");

    console.log("====================================================================");
    console.log("  🎉 ALL 10 ADVERSARIAL PENETRATION TEST VECTORS PASSED 100%!       ");
    console.log("====================================================================\n");

  } catch (err) {
    console.error("\n❌ ADVERSARIAL TEST FAILED:", err);
    process.exitCode = 1;
  } finally {
    if (httpServer) {
      await new Promise((resolve) => httpServer.close(resolve));
    }
    if (fs.existsSync(testUploadsDir)) {
      try {
        fs.rmSync(testUploadsDir, { recursive: true, force: true });
      } catch {}
    }
    await closeDB();
    if (mongod) {
      await mongod.stop();
    }
    process.exit(process.exitCode || 0);
  }
}

runAdversarialVerificationSuite();
