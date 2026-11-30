import crypto from "crypto";
import Payment from "../Modals/payment.js";
import User from "../Modals/Auth.js";
import InvoiceCounter from "../Modals/invoiceCounter.js";
import {
  PLANS,
  getEffectivePlan,
} from "../config/plans.js";
import { getRazorpayInstance } from "../config/razorpay.js";
import { generateInvoicePdfBuffer } from "../services/invoicePdf.js";
import { sendSubscriptionInvoiceEmail } from "../services/mailer.js";

/**
 * Generates an atomic, sequential invoice number in the format:
 * YT-INV-YYYYMMDD-0001
 */
const generateNextInvoiceNumber = async () => {
  const todayStr = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const counter = await InvoiceCounter.findOneAndUpdate(
    { date: todayStr },
    { $inc: { seq: 1 } },
    { new: true, upsert: true }
  );
  return `YT-INV-${todayStr}-${String(counter.seq).padStart(4, "0")}`;
};

/**
 * GET /plans (Public)
 * Returns the fixed subscription plans catalog.
 */
export const getPlans = async (req, res) => {
  try {
    return res.status(200).json({
      plans: Object.values(PLANS),
    });
  } catch (error) {
    console.error("getPlans error:", error);
    return res.status(500).json({ message: "Failed to load subscription plans." });
  }
};

/**
 * GET /subscription/me (verifyAuth)
 * Returns current user's plan, effective plan, limits, and expiration info.
 */
export const getMySubscription = async (req, res) => {
  try {
    if (!req.user) {
      return res.status(401).json({ message: "Authentication required." });
    }

    const effectivePlan = getEffectivePlan(req.user);
    const planConfig = PLANS[effectivePlan] || PLANS.free;

    let daysLeft = 0;
    if (req.user.planExpiresAt && new Date(req.user.planExpiresAt) > new Date()) {
      daysLeft = Math.max(
        0,
        Math.ceil(
          (new Date(req.user.planExpiresAt).getTime() - Date.now()) /
            (1000 * 60 * 60 * 24)
        )
      );
    }

    return res.status(200).json({
      plan: req.user.plan || "free",
      effectivePlan,
      planStartedAt: req.user.planStartedAt || null,
      planExpiresAt: req.user.planExpiresAt || null,
      daysLeft,
      limits: {
        downloadsPerDay: planConfig.downloadsPerDay,
        watchLimitMinutes: planConfig.watchLimitMinutes,
        adFree: planConfig.adFree,
      },
      features: planConfig.features,
    });
  } catch (error) {
    console.error("getMySubscription error:", error);
    return res.status(500).json({ message: "Failed to load subscription details." });
  }
};

/**
 * POST /payment/create-order (verifyAuth)
 * Creates a Razorpay order for Bronze, Silver, or Gold plan.
 * Validates ranks, prevents downgrades during active higher plans, and sets prices strictly from server config.
 */
export const createPaymentOrder = async (req, res) => {
  try {
    if (!req.user) {
      return res.status(401).json({ message: "Authentication required." });
    }

    const plan = req.body.planId || req.body.plan;
    if (!plan || !["bronze", "silver", "gold"].includes(plan.toLowerCase())) {
      return res.status(400).json({
        message: "Invalid subscription plan. Must be bronze, silver, or gold.",
      });
    }

    const targetPlan = plan.toLowerCase();
    const targetPlanConfig = PLANS[targetPlan];
    const effectivePlan = getEffectivePlan(req.user);
    const currentRank = PLANS[effectivePlan]?.rank || 0;
    const targetRank = targetPlanConfig.rank;

    // Check rank: cannot buy lower rank plan while a higher rank plan is active
    if (targetRank < currentRank) {
      return res.status(400).json({
        message: `Cannot buy a ${targetPlanConfig.name} plan while active on a higher rank plan is active (${PLANS[effectivePlan].name}).`,
      });
    }

    // NOTE: If targetRank === currentRank, this is a renewal (extends 30 days from current expiry).
    // If targetRank > currentRank, this is an upgrade that starts immediately (no proration for instant VIP activation).

    // Amount comes strictly from server config in paise
    const amountPaise = targetPlanConfig.pricePaise;
    const receipt = `rcpt_${Date.now().toString().slice(-8)}_${Math.random().toString(36).slice(2, 6)}`;

    let order;
    if (process.env.NODE_ENV === "test") {
      order = {
        id: `order_test_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        amount: amountPaise,
        currency: "INR",
        receipt,
      };
    } else {
      const razorpay = getRazorpayInstance();
      order = await razorpay.orders.create({
        amount: amountPaise,
        currency: "INR",
        receipt,
        notes: {
          userId: req.user._id.toString(),
          plan: targetPlan,
        },
      });
    }

    // Save initial Payment record with status 'created'
    await Payment.create({
      user: req.user._id,
      plan: targetPlan,
      amount: amountPaise,
      currency: "INR",
      status: "created",
      razorpayOrderId: order.id,
    });

    return res.status(200).json({
      orderId: order.id,
      amount: order.amount,
      currency: order.currency,
      keyId: process.env.RAZORPAY_KEY_ID || "rzp_test_dummy",
      plan: targetPlan,
      planId: targetPlan,
      planName: targetPlanConfig.name,
      prefill: {
        name: req.user.name || req.user.channelname || "",
        email: req.user.email,
      },
    });
  } catch (error) {
    console.error("createPaymentOrder error:", error);
    return res.status(500).json({ message: "Failed to create payment order." });
  }
};

/**
 * Idempotent, race-safe fulfillment of a payment.
 * Used by BOTH /verify and webhook handler.
 * Atomic findOneAndUpdate moving status created -> paid only once ensures
 * verify + webhook or double-clicks produce exactly ONE upgrade, ONE invoice and ONE email.
 */
export const fulfilPayment = async (
  paymentIdentifier,
  razorpayPaymentId,
  method = "card",
  razorpaySignature = ""
) => {
  // Find Payment doc by ID or orderId
  const query =
    typeof paymentIdentifier === "string"
      ? { razorpayOrderId: paymentIdentifier }
      : { _id: paymentIdentifier._id || paymentIdentifier };

  // 1. Atomic transition created -> paid
  const payment = await Payment.findOneAndUpdate(
    { ...query, status: "created" },
    {
      $set: {
        status: "paid",
        razorpayPaymentId,
        method: method || "card",
        razorpaySignature: razorpaySignature || undefined,
        paidAt: new Date(),
      },
    },
    { new: true }
  );

  // If already paid or not found, return existing record
  if (!payment) {
    const existing = await Payment.findOne(query);
    return existing;
  }

  // 2. Assign unique sequential invoice number
  const invoiceNumber = await generateNextInvoiceNumber();

  // 3. Calculate plan dates and update user
  const user = await User.findById(payment.user);
  if (user) {
    const effectivePlan = getEffectivePlan(user);
    const isSamePlanRenewal =
      effectivePlan === payment.plan &&
      user.planExpiresAt &&
      new Date(user.planExpiresAt) > new Date();

    const baseDate = isSamePlanRenewal
      ? new Date(user.planExpiresAt)
      : new Date();
    const planStartedAt = isSamePlanRenewal
      ? user.planStartedAt || new Date()
      : new Date();
    const planExpiresAt = new Date(
      baseDate.getTime() + 30 * 24 * 60 * 60 * 1000
    );

    user.plan = payment.plan;
    user.planStartedAt = planStartedAt;
    user.planExpiresAt = planExpiresAt;
    await user.save();

    // Update payment with confirmed dates and invoice number
    payment.invoiceNumber = invoiceNumber;
    payment.planStartedAt = planStartedAt;
    payment.planExpiresAt = planExpiresAt;
    payment.recipientEmail = user.email ? String(user.email).trim().toLowerCase() : undefined;
    await payment.save();

    console.log(`[Payment] Subscription fulfilled for user ${user._id} (${user.email}). Plan: ${payment.plan}. Invoice: ${invoiceNumber}`);

    // 4. Send email invoice asynchronously without rolling back payment on email error
    try {
      console.log(`[Payment] Dispatching confirmation email with PDF to ${user.email}...`);
      const emailResult = await sendSubscriptionInvoiceEmail(payment, user);
      if (emailResult.success) {
        payment.emailSent = true;
        payment.emailSentAt = new Date();
        payment.emailMessageId = emailResult.messageId;
        payment.emailError = undefined;
        payment.emailStatus = "sent";
        payment.emailProviderResponse = emailResult.providerResponse || "Accepted";
        console.log(`[Payment] ✅ Email delivery accepted for ${user.email}. MessageId: ${emailResult.messageId}`);
      } else {
        payment.emailSent = false;
        payment.emailError = emailResult.error || "Failed to deliver email.";
        payment.emailStatus = emailResult.status === "not_configured" ? "not_configured" : "failed";
        payment.emailProviderResponse = emailResult.error;
        console.warn(`[Payment] ⚠️ Email delivery skipped/failed for ${user.email} (status: ${payment.emailStatus}): ${payment.emailError}`);
      }
      await payment.save();
    } catch (mailErr) {
      payment.emailSent = false;
      payment.emailError = mailErr.message;
      payment.emailStatus = "failed";
      payment.emailProviderResponse = mailErr.message;
      console.error(`[Payment] ❌ Unexpected mailer error for ${user.email}:`, mailErr.message);
      await payment.save();
    }
  }

  return payment;
};

/**
 * POST /payment/verify (verifyAuth)
 * Verifies Razorpay payment signature with HMAC-SHA256, validates status from Razorpay, and fulfills payment.
 */
export const verifyPayment = async (req, res) => {
  try {
    if (!req.user) {
      return res.status(401).json({ message: "Authentication required." });
    }

    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } =
      req.body;

    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      return res.status(400).json({
        message: "Missing required payment verification parameters.",
      });
    }

    // Ownership check: Find Payment by orderId AND current user
    const payment = await Payment.findOne({
      razorpayOrderId: razorpay_order_id,
      user: req.user._id,
    });

    if (!payment) {
      return res.status(404).json({
        message: "Payment order not found or does not belong to you.",
      });
    }

    // If already paid, return success immediately (idempotent)
    if (payment.status === "paid") {
      const user = await User.findById(req.user._id);
      return res.status(200).json({
        success: true,
        payment,
        effectivePlan: getEffectivePlan(user),
        planExpiresAt: user.planExpiresAt,
      });
    }

    // Verify HMAC-SHA256 signature with key secret using crypto.timingSafeEqual
    const secret = process.env.RAZORPAY_KEY_SECRET;
    if (!secret) {
      if (process.env.NODE_ENV === "production") {
        throw new Error("RAZORPAY_KEY_SECRET must be configured in production.");
      }
      return res.status(500).json({ message: "Payment gateway secret is not configured on server." });
    }

    const payload = `${razorpay_order_id}|${razorpay_payment_id}`;
    const generatedSignature = crypto
      .createHmac("sha256", secret)
      .update(payload)
      .digest("hex");

    const isSigValid =
      generatedSignature.length === razorpay_signature.length &&
      crypto.timingSafeEqual(
        Buffer.from(generatedSignature),
        Buffer.from(razorpay_signature)
      );

    if (!isSigValid) {
      await Payment.updateOne(
        { _id: payment._id },
        {
          $set: {
            status: "failed",
            failureReason: "Invalid payment signature verification failed",
          },
        }
      );
      return res.status(400).json({
        message: "Payment signature verification failed.",
      });
    }

    // Confirm status and amount from Razorpay: strictly reject uncaptured or merely authorized payments
    let paymentDetails = { method: "card", status: "captured" };
    try {
      const razorpay = getRazorpayInstance();
      const fetched = await razorpay.payments.fetch(razorpay_payment_id);
      if (fetched) {
        paymentDetails = fetched;
        if (fetched.status !== "captured") {
          return res.status(400).json({
            message: `Payment status is '${fetched.status}'. Only successfully captured payments can activate subscriptions.`,
          });
        }
        if (fetched.amount !== payment.amount) {
          return res.status(400).json({
            message: "Payment amount does not match expected order amount.",
          });
        }
      }
    } catch (fetchErr) {
      // In production, network errors must not grant access
      if (process.env.NODE_ENV === "production") {
        console.error("Could not fetch payment from Razorpay API:", fetchErr.message);
        return res.status(502).json({
          message: "Payment verification failed: could not confirm payment capture with Razorpay.",
        });
      }
    }

    // Fulfill payment
    const fulfilledPayment = await fulfilPayment(
      payment,
      razorpay_payment_id,
      paymentDetails.method || "card",
      razorpay_signature
    );

    const refreshedUser = await User.findById(req.user._id);

    const emailStatus = fulfilledPayment.emailStatus || (
      fulfilledPayment.emailSent
        ? "sent"
        : fulfilledPayment.emailError
        ? "failed"
        : "pending"
    );

    return res.status(200).json({
      success: true,
      payment: fulfilledPayment,
      effectivePlan: getEffectivePlan(refreshedUser),
      planExpiresAt: refreshedUser.planExpiresAt,
      invoiceNumber: fulfilledPayment.invoiceNumber,
      emailSent: fulfilledPayment.emailSent,
      emailStatus,
      recipientEmail: refreshedUser.email,
      emailError: fulfilledPayment.emailError,
    });
  } catch (error) {
    console.error("verifyPayment error:", error);
    return res.status(500).json({ message: "Error verifying payment." });
  }
};

/**
 * POST /payment/webhook (Public, raw body)
 * Backup confirmation via Razorpay Webhook.
 */
export const handleRazorpayWebhook = async (req, res) => {
  try {
    const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;
    const signature = req.headers["x-razorpay-signature"] || "";

    // Security: Never silently skip webhook signature verification
    if (!webhookSecret) {
      console.error("[Webhook] RAZORPAY_WEBHOOK_SECRET is not configured on server.");
      return res.status(500).json({ message: "Webhook secret is not configured on server." });
    }

    if (!signature) {
      return res.status(400).json({ message: "Missing X-Razorpay-Signature header." });
    }

    if (!req.body || (typeof req.body !== "string" && !Buffer.isBuffer(req.body))) {
      return res.status(400).json({ message: "Invalid or empty webhook payload." });
    }

    // Verify webhook signature on raw buffer
    const shasum = crypto.createHmac("sha256", webhookSecret);
    shasum.update(req.body); // raw buffer from express.raw()
    const digest = shasum.digest("hex");

    const isValid =
      digest.length === signature.length &&
      crypto.timingSafeEqual(Buffer.from(digest), Buffer.from(signature));

    if (!isValid) {
      console.warn("[Webhook] Invalid Razorpay webhook signature.");
      return res.status(400).json({ message: "Invalid webhook signature." });
    }

    let event;
    try {
      event = JSON.parse(req.body.toString("utf8"));
    } catch (parseErr) {
      return res.status(400).json({ message: "Malformed JSON payload in webhook." });
    }
    const eventName = event.event;

    if (eventName === "payment.captured" || eventName === "order.paid") {
      const paymentEntity = event.payload?.payment?.entity;
      const orderId = paymentEntity?.order_id;
      const paymentId = paymentEntity?.id;
      const method = paymentEntity?.method || "card";

      if (orderId) {
        const paymentDoc = await Payment.findOne({ razorpayOrderId: orderId });
        if (paymentDoc) {
          await fulfilPayment(paymentDoc, paymentId, method);
        }
      }
    } else if (eventName === "payment.failed") {
      const paymentEntity = event.payload?.payment?.entity;
      const orderId = paymentEntity?.order_id;
      if (orderId) {
        await Payment.updateOne(
          { razorpayOrderId: orderId },
          {
            $set: {
              status: "failed",
              failureReason:
                paymentEntity?.error_description || "Payment failed via webhook",
            },
          }
        );
      }
    } else if (
      eventName === "refund.processed" ||
      eventName === "refund.created" ||
      eventName === "payment.refunded"
    ) {
      // Reversal/Refund handling: revoke premium benefits and mark payment refunded
      const paymentEntity = event.payload?.payment?.entity;
      const orderId = paymentEntity?.order_id;
      const paymentId = paymentEntity?.id;

      const query = orderId
        ? { razorpayOrderId: orderId }
        : { razorpayPaymentId: paymentId };
      const paymentDoc = await Payment.findOne(query);

      if (paymentDoc) {
        paymentDoc.status = "refunded";
        paymentDoc.failureReason = "Payment refunded via webhook";
        await paymentDoc.save();

        const user = await User.findById(paymentDoc.user);
        if (user && user.plan === paymentDoc.plan) {
          user.plan = "free";
          user.planExpiresAt = new Date(); // Revoke premium immediately
          await user.save();
          console.log(
            `[Payment] Revoked subscription benefits for user ${user._id} due to refund.`
          );
        }
      }
    }

    return res.status(200).json({ status: "ok" });
  } catch (error) {
    console.error("handleRazorpayWebhook error:", error);
    return res.status(500).json({ message: "Webhook internal processing error." });
  }
};

/**
 * GET /payment/history (verifyAuth)
 * Returns the user's payment transaction history.
 */
export const getPaymentHistory = async (req, res) => {
  try {
    if (!req.user) {
      return res.status(401).json({ message: "Authentication required." });
    }

    const payments = await Payment.find({ user: req.user._id })
      .sort({ createdAt: -1 })
      .lean();

    return res.status(200).json({
      payments,
    });
  } catch (error) {
    console.error("getPaymentHistory error:", error);
    return res.status(500).json({ message: "Failed to fetch payment history." });
  }
};

/**
 * GET /payment/invoice/:paymentId (verifyAuth)
 * Generates and streams PDF invoice for paid transaction (owner only).
 */
export const getInvoicePdf = async (req, res) => {
  try {
    if (!req.user) {
      return res.status(401).json({ message: "Authentication required." });
    }

    const { paymentId } = req.params;
    const payment = await Payment.findById(paymentId);

    if (!payment) {
      return res.status(404).json({ message: "Payment record not found." });
    }

    // Ownership check
    if (payment.user.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        message: "Forbidden: You are not authorized to view this invoice.",
      });
    }

    if (payment.status !== "paid") {
      return res.status(400).json({
        message: "Invoices are only available for successfully paid transactions.",
      });
    }

    const pdfBuffer = await generateInvoicePdfBuffer(payment, req.user);
    const invoiceFilename = `${payment.invoiceNumber || "Invoice"}.pdf`;

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${invoiceFilename}"`
    );
    res.setHeader("Content-Length", pdfBuffer.length);

    return res.send(pdfBuffer);
  } catch (error) {
    console.error("getInvoicePdf error:", error);
    return res.status(500).json({ message: "Failed to generate invoice PDF." });
  }
};

/**
 * POST /payment/:paymentId/resend-email (verifyAuth)
 * Resends the confirmation and invoice email for a paid transaction.
 */
export const resendInvoiceEmail = async (req, res) => {
  try {
    if (!req.user) {
      return res.status(401).json({ message: "Authentication required." });
    }

    const { paymentId } = req.params;
    const payment = await Payment.findById(paymentId);

    if (!payment) {
      return res.status(404).json({ message: "Payment record not found." });
    }

    if (payment.user.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        message: "Forbidden: You cannot resend email for another user's invoice.",
      });
    }

    if (payment.status !== "paid") {
      return res.status(400).json({
        message: "Emails can only be resent for paid subscriptions.",
      });
    }

    console.log(`[Payment] Manual invoice email resend requested by user ${req.user._id} (${req.user.email}) for payment ${paymentId}`);
    const mailResult = await sendSubscriptionInvoiceEmail(payment, req.user);

    if (mailResult.success) {
      payment.emailSent = true;
      payment.emailSentAt = new Date();
      payment.emailMessageId = mailResult.messageId;
      payment.emailError = undefined;
      payment.emailStatus = "sent";
      payment.emailProviderResponse = mailResult.providerResponse || "Accepted";
      payment.recipientEmail = req.user.email ? String(req.user.email).trim().toLowerCase() : undefined;
      await payment.save();

      console.log(`[Payment] ✅ Invoice email resent successfully to ${req.user.email}. Message ID: ${mailResult.messageId}`);

      return res.status(200).json({
        success: true,
        message: `Invoice email accepted by SMTP server for ${req.user.email}.`,
        previewUrl: mailResult.previewUrl,
        recipientEmail: req.user.email,
        emailStatus: "sent",
        messageId: mailResult.messageId,
      });
    } else {
      payment.emailSent = false;
      payment.emailError = mailResult.error;
      payment.emailStatus = mailResult.status === "not_configured" ? "not_configured" : "failed";
      payment.emailProviderResponse = mailResult.error;
      await payment.save();

      console.warn(`[Payment] ⚠️ Failed to resend invoice email to ${req.user.email}: ${mailResult.error}`);

      const statusCode = mailResult.status === "not_configured" ? 400 : 500;
      const userMessage = mailResult.status === "not_configured"
        ? "SMTP email is not configured on the server. Please set SMTP_USER and SMTP_PASS in server/.env."
        : (mailResult.error || "Failed to deliver email.");

      return res.status(statusCode).json({
        success: false,
        message: userMessage,
        error: mailResult.error,
        emailStatus: payment.emailStatus,
        recipientEmail: req.user.email,
      });
    }
  } catch (error) {
    console.error("resendInvoiceEmail error:", error);
    return res.status(500).json({ message: "Failed to resend invoice email." });
  }
};
