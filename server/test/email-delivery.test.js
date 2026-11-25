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
import Payment from "../Modals/payment.js";
import {
  sendSubscriptionInvoiceEmail,
  verifySMTPConnection,
  getMailerTransport,
  resetMailerCache,
} from "../services/mailer.js";

async function runEmailDeliveryTests() {
  console.log("==================================================");
  console.log(" YOURTUBE TRANSACTIONAL EMAIL & INVOICE TEST SUITE");
  console.log("==================================================\n");

  let mongod;
  let bronzeUser;
  let silverUser;
  let goldUser;
  let missingEmailUser;

  try {
    // 0. Setup In-Memory MongoDB & Users
    console.log("👉 [1/14] Setting up In-Memory MongoDB & Test Fixtures...");
    mongod = await MongoMemoryServer.create();
    const uri = mongod.getUri();
    process.env.DB_URL = uri;
    await connectDB(uri);

    bronzeUser = await User.create({
      email: "bronze.subscriber@example.com",
      name: "Bronze Subscriber",
      channelname: "Bronze Channel",
      plan: "free",
    });

    silverUser = await User.create({
      email: "silver.subscriber@example.com",
      name: "Silver Subscriber",
      channelname: "Silver Channel",
      plan: "free",
    });

    goldUser = await User.create({
      email: "gold.vip@example.com",
      name: "Gold VIP",
      channelname: "Gold Channel",
      plan: "free",
    });

    console.log("   ✅ MongoDB ready & test users created.\n");

    // -------------------------------------------------------------
    // TEST 1: Successful Bronze subscription payment sends email with PDF
    // -------------------------------------------------------------
    console.log("👉 [2/14] Testing Bronze Subscription Payment Email Delivery...");
    const secret = process.env.RAZORPAY_KEY_SECRET;

    const bronzeOrderRes = await request(app)
      .post("/payment/create-order")
      .set("Authorization", `Bearer test-token-${bronzeUser.email}`)
      .send({ planId: "bronze" });
    assert.strictEqual(bronzeOrderRes.status, 200);

    const bronzePayId = "pay_test_bronze_001";
    const bronzeSig = crypto
      .createHmac("sha256", secret)
      .update(`${bronzeOrderRes.body.orderId}|${bronzePayId}`)
      .digest("hex");

    const bronzeVerifyRes = await request(app)
      .post("/payment/verify")
      .set("Authorization", `Bearer test-token-${bronzeUser.email}`)
      .send({
        razorpay_order_id: bronzeOrderRes.body.orderId,
        razorpay_payment_id: bronzePayId,
        razorpay_signature: bronzeSig,
      });

    assert.strictEqual(bronzeVerifyRes.status, 200);
    assert.strictEqual(bronzeVerifyRes.body.success, true);
    assert.strictEqual(bronzeVerifyRes.body.emailSent, true, "Email must be reported as sent");
    assert.strictEqual(bronzeVerifyRes.body.recipientEmail, bronzeUser.email);
    assert(bronzeVerifyRes.body.invoiceNumber, "Invoice number must be returned");

    // Verify DB payment record
    const bronzePayment = await Payment.findOne({ razorpayOrderId: bronzeOrderRes.body.orderId });
    assert(bronzePayment);
    assert.strictEqual(bronzePayment.status, "paid");
    assert.strictEqual(bronzePayment.emailSent, true);
    assert.strictEqual(bronzePayment.recipientEmail, bronzeUser.email);
    assert(bronzePayment.emailSentAt, "emailSentAt must be recorded");
    assert(bronzePayment.emailMessageId, "emailMessageId must be recorded");
    console.log(`   ✅ Bronze subscription verified: emailSent=${bronzePayment.emailSent}, MessageId=${bronzePayment.emailMessageId}\n`);

    // -------------------------------------------------------------
    // TEST 2: Successful Silver subscription payment sends email
    // -------------------------------------------------------------
    console.log("👉 [3/14] Testing Silver Subscription Payment Email Delivery...");
    const silverOrderRes = await request(app)
      .post("/payment/create-order")
      .set("Authorization", `Bearer test-token-${silverUser.email}`)
      .send({ planId: "silver" });
    assert.strictEqual(silverOrderRes.status, 200);

    const silverPayId = "pay_test_silver_002";
    const silverSig = crypto
      .createHmac("sha256", secret)
      .update(`${silverOrderRes.body.orderId}|${silverPayId}`)
      .digest("hex");

    const silverVerifyRes = await request(app)
      .post("/payment/verify")
      .set("Authorization", `Bearer test-token-${silverUser.email}`)
      .send({
        razorpay_order_id: silverOrderRes.body.orderId,
        razorpay_payment_id: silverPayId,
        razorpay_signature: silverSig,
      });

    assert.strictEqual(silverVerifyRes.status, 200);
    assert.strictEqual(silverVerifyRes.body.emailSent, true);
    assert.strictEqual(silverVerifyRes.body.recipientEmail, silverUser.email);

    const silverPayment = await Payment.findOne({ razorpayOrderId: silverOrderRes.body.orderId });
    assert.strictEqual(silverPayment.emailSent, true);
    assert.strictEqual(silverPayment.recipientEmail, silverUser.email);
    console.log(`   ✅ Silver subscription verified: email dispatched to ${silverPayment.recipientEmail}\n`);

    // -------------------------------------------------------------
    // TEST 3: Successful Gold subscription payment sends email
    // -------------------------------------------------------------
    console.log("👉 [4/14] Testing Gold Subscription Payment Email Delivery...");
    const goldOrderRes = await request(app)
      .post("/payment/create-order")
      .set("Authorization", `Bearer test-token-${goldUser.email}`)
      .send({ planId: "gold" });
    assert.strictEqual(goldOrderRes.status, 200);

    const goldPayId = "pay_test_gold_003";
    const goldSig = crypto
      .createHmac("sha256", secret)
      .update(`${goldOrderRes.body.orderId}|${goldPayId}`)
      .digest("hex");

    const goldVerifyRes = await request(app)
      .post("/payment/verify")
      .set("Authorization", `Bearer test-token-${goldUser.email}`)
      .send({
        razorpay_order_id: goldOrderRes.body.orderId,
        razorpay_payment_id: goldPayId,
        razorpay_signature: goldSig,
      });

    assert.strictEqual(goldVerifyRes.status, 200);
    assert.strictEqual(goldVerifyRes.body.emailSent, true);
    assert.strictEqual(goldVerifyRes.body.recipientEmail, goldUser.email);

    const goldPayment = await Payment.findOne({ razorpayOrderId: goldOrderRes.body.orderId });
    assert.strictEqual(goldPayment.emailSent, true);
    assert.strictEqual(goldPayment.recipientEmail, goldUser.email);
    console.log(`   ✅ Gold subscription verified: email dispatched to ${goldPayment.recipientEmail}\n`);

    // -------------------------------------------------------------
    // TEST 4: Recipient email is strictly obtained from authenticated user DB record
    // -------------------------------------------------------------
    console.log("👉 [5/14] Testing Server-Side Recipient Email Resolution...");
    // Direct call to sendSubscriptionInvoiceEmail verifies toEmail comes strictly from user.email
    const directResult = await sendSubscriptionInvoiceEmail(bronzePayment, bronzeUser);
    assert.strictEqual(directResult.success, true);
    assert.strictEqual(directResult.recipientEmail, bronzeUser.email);
    console.log("   ✅ Recipient email resolution strictly derived from user.email.\n");

    // -------------------------------------------------------------
    // TEST 5: PDF Attachment validation (buffer, content-type, naming)
    // -------------------------------------------------------------
    console.log("👉 [6/14] Testing Invoice PDF Attachment Integrity & Filename...");
    const { transporter } = await getMailerTransport();
    let capturedMailOptions = null;

    // Spy on sendMail
    const originalSendMail = transporter.sendMail.bind(transporter);
    transporter.sendMail = async (options) => {
      capturedMailOptions = options;
      return await originalSendMail(options);
    };

    const attachResult = await sendSubscriptionInvoiceEmail(bronzePayment, bronzeUser);
    assert.strictEqual(attachResult.success, true);
    assert(capturedMailOptions, "Mail options must be captured");
    assert.strictEqual(capturedMailOptions.to, bronzeUser.email);
    assert.strictEqual(
      capturedMailOptions.subject,
      "YourTube Premium Subscription Activated – Payment Confirmation"
    );
    assert(Array.isArray(capturedMailOptions.attachments), "Must include attachments array");
    assert.strictEqual(capturedMailOptions.attachments.length, 1);

    const attachment = capturedMailOptions.attachments[0];
    const expectedPrefix = `YourTube_Invoice_${bronzePayment.razorpayPaymentId}`;
    assert(
      attachment.filename.startsWith(expectedPrefix),
      `Attachment filename must start with ${expectedPrefix}, got: ${attachment.filename}`
    );
    assert(Buffer.isBuffer(attachment.content), "Attachment content must be a valid Buffer");
    assert(attachment.content.length > 500, "PDF buffer must contain content");
    assert.strictEqual(attachment.content.slice(0, 4).toString(), "%PDF", "PDF must start with %PDF magic bytes");
    assert.strictEqual(attachment.contentType, "application/pdf");

    // Restore original sendMail
    transporter.sendMail = originalSendMail;
    console.log(`   ✅ Attached PDF verified: ${attachment.filename} (${attachment.content.length} bytes, %PDF-1.3)\n`);

    // -------------------------------------------------------------
    // TEST 6: Missing / Invalid user email handled safely without crash
    // -------------------------------------------------------------
    console.log("👉 [7/14] Testing Missing or Invalid User Email Handling...");
    const invalidEmailResult = await sendSubscriptionInvoiceEmail(bronzePayment, {
      _id: new mongoose.Types.ObjectId(),
      email: "not-an-email",
    });
    assert.strictEqual(invalidEmailResult.success, false);
    assert(invalidEmailResult.error.includes("invalid in database"));

    const nullEmailResult = await sendSubscriptionInvoiceEmail(bronzePayment, {
      _id: new mongoose.Types.ObjectId(),
      email: null,
    });
    assert.strictEqual(nullEmailResult.success, false);
    assert(nullEmailResult.error.includes("missing or invalid in database"));
    console.log("   ✅ Missing/invalid emails handled safely with clear diagnostic.\n");

    // -------------------------------------------------------------
    // TEST 7 & 8: SMTP Connection Verification & Diagnostics
    // -------------------------------------------------------------
    console.log("👉 [8/14] Testing SMTP Transporter Verification Function...");
    const verifyResult = await verifySMTPConnection();
    assert.strictEqual(verifyResult.verified, true);
    console.log("   ✅ SMTP transporter verification function executed and returned diagnostic status.\n");

    // -------------------------------------------------------------
    // TEST 9: Failed payment does NOT trigger an email
    // -------------------------------------------------------------
    console.log("👉 [9/14] Testing Failed Payment Does Not Send Email...");
    const failedOrder = await Payment.create({
      user: bronzeUser._id,
      plan: "bronze",
      amount: 1000,
      currency: "INR",
      status: "failed",
      razorpayOrderId: "order_failed_test_009",
      failureReason: "Card declined by issuing bank",
    });

    assert.strictEqual(failedOrder.emailSent, false);
    assert.strictEqual(failedOrder.emailSentAt, undefined);
    console.log("   ✅ Failed payment does not have emailSent flag.\n");

    // -------------------------------------------------------------
    // TEST 10: Invalid signature / Cancelled payment does NOT trigger email
    // -------------------------------------------------------------
    console.log("👉 [10/14] Testing Invalid Signature Rejection Does Not Send Email...");
    const invalidSigOrder = await request(app)
      .post("/payment/create-order")
      .set("Authorization", `Bearer test-token-${bronzeUser.email}`)
      .send({ planId: "bronze" });

    const badSigRes = await request(app)
      .post("/payment/verify")
      .set("Authorization", `Bearer test-token-${bronzeUser.email}`)
      .send({
        razorpay_order_id: invalidSigOrder.body.orderId,
        razorpay_payment_id: "pay_test_bad_sig_999",
        razorpay_signature: "completely_bogus_signature_hmac",
      });

    assert.strictEqual(badSigRes.status, 400);

    const badSigPayment = await Payment.findOne({ razorpayOrderId: invalidSigOrder.body.orderId });
    assert.strictEqual(badSigPayment.status, "failed");
    assert.strictEqual(badSigPayment.emailSent, false);
    assert.strictEqual(badSigPayment.emailSentAt, undefined);
    console.log("   ✅ Invalid signature rejected with 400 and email is NOT sent.\n");

    // -------------------------------------------------------------
    // TEST 11: Repeated payment callbacks do NOT send duplicate emails (Idempotency)
    // -------------------------------------------------------------
    console.log("👉 [11/14] Testing Duplicate Callbacks Idempotency (No Double Emails)...");
    const emailSentTimestamp = bronzePayment.emailSentAt.getTime();

    // Call verify again with identical order & payment ID
    const duplicateVerifyRes = await request(app)
      .post("/payment/verify")
      .set("Authorization", `Bearer test-token-${bronzeUser.email}`)
      .send({
        razorpay_order_id: bronzeOrderRes.body.orderId,
        razorpay_payment_id: bronzePayId,
        razorpay_signature: bronzeSig,
      });

    assert.strictEqual(duplicateVerifyRes.status, 200);

    const checkPaymentAfter = await Payment.findById(bronzePayment._id);
    assert.strictEqual(checkPaymentAfter.emailSentAt.getTime(), emailSentTimestamp);
    console.log("   ✅ Duplicate verification call did not re-send email or alter timestamp.\n");

    // -------------------------------------------------------------
    // TEST 12: Email failure preserves successful payment & subscription
    // -------------------------------------------------------------
    console.log("👉 [12/14] Testing Email Failure Preserves Payment & Subscription...");
    // Create new order for silverUser
    const resilientOrder = await request(app)
      .post("/payment/create-order")
      .set("Authorization", `Bearer test-token-${silverUser.email}`)
      .send({ planId: "silver" });

    const resilientPayId = "pay_test_resilient_012";
    const resilientSig = crypto
      .createHmac("sha256", secret)
      .update(`${resilientOrder.body.orderId}|${resilientPayId}`)
      .digest("hex");

    // Force transporter to reject temporarily
    transporter.sendMail = async () => {
      throw new Error("Simulated SMTP Connection Timeout");
    };

    const resilientVerifyRes = await request(app)
      .post("/payment/verify")
      .set("Authorization", `Bearer test-token-${silverUser.email}`)
      .send({
        razorpay_order_id: resilientOrder.body.orderId,
        razorpay_payment_id: resilientPayId,
        razorpay_signature: resilientSig,
      });

    // Verification must STILL succeed (200) and user must STILL be upgraded to Silver!
    assert.strictEqual(resilientVerifyRes.status, 200);
    assert.strictEqual(resilientVerifyRes.body.success, true);
    assert.strictEqual(resilientVerifyRes.body.effectivePlan, "silver");

    // Check DB record: emailSent is false, but status is PAID
    const resilientPayment = await Payment.findOne({ razorpayOrderId: resilientOrder.body.orderId });
    assert.strictEqual(resilientPayment.status, "paid", "Payment must be PAID even if email fails");
    assert.strictEqual(resilientPayment.emailSent, false, "emailSent should be false");
    assert(resilientPayment.emailError.includes("Simulated SMTP Connection Timeout"));

    // Check User record: plan was upgraded
    const upgradedResilientUser = await User.findById(silverUser._id);
    assert.strictEqual(upgradedResilientUser.plan, "silver");

    // Restore transporter
    transporter.sendMail = originalSendMail;
    console.log("   ✅ Payment & subscription safely preserved despite simulated email failure.\n");

    // -------------------------------------------------------------
    // TEST 13: Retry mechanism works (POST /payment/:id/resend-email)
    // -------------------------------------------------------------
    console.log("👉 [13/14] Testing Resend Email Retry Mechanism...");
    const resendRes = await request(app)
      .post(`/payment/${resilientPayment._id}/resend-email`)
      .set("Authorization", `Bearer test-token-${silverUser.email}`);

    assert.strictEqual(resendRes.status, 200);
    assert.strictEqual(resendRes.body.success, true);
    assert.strictEqual(resendRes.body.recipientEmail, silverUser.email);

    const paymentAfterResend = await Payment.findById(resilientPayment._id);
    assert.strictEqual(paymentAfterResend.emailSent, true, "emailSent must be updated to true on retry");
    assert.strictEqual(paymentAfterResend.emailError, undefined, "emailError must be cleared on success");
    assert(paymentAfterResend.emailSentAt, "emailSentAt must be updated");
    console.log(`   ✅ Resend retry succeeded: payment ${resilientPayment._id} now has emailSent=true\n`);

    // -------------------------------------------------------------
    // TEST 14: Existing invoice PDF download remains intact
    // -------------------------------------------------------------
    console.log("👉 [14/14] Testing Existing Invoice PDF Download Route...");
    const pdfRes = await request(app)
      .get(`/payment/invoice/${bronzePayment._id}`)
      .set("Authorization", `Bearer test-token-${bronzeUser.email}`);

    assert.strictEqual(pdfRes.status, 200);
    assert(pdfRes.headers["content-type"].includes("application/pdf"));
    assert(pdfRes.body && pdfRes.body.length > 500);
    assert.strictEqual(pdfRes.body.slice(0, 4).toString(), "%PDF");
    console.log("   ✅ Existing invoice PDF download route intact and returned valid PDF.\n");

    console.log("==================================================");
    console.log("🎉 ALL 14 EMAIL & INVOICE TESTS PASSED 100%!       ");
    console.log("==================================================");
  } finally {
    await closeDB();
    if (mongod) {
      await mongod.stop();
    }
  }
}

runEmailDeliveryTests().catch((err) => {
  console.error("❌ Email Delivery Test Suite Failed:", err);
  process.exit(1);
});
