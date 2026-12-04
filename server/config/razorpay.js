import Razorpay from "razorpay";
import {
  verifySMTPConnection,
  logSMTPDiagnostics,
  isEmailConfigured,
} from "../services/mailer.js";

/**
 * Returns a configured Razorpay instance.
 * Fails safely if credentials are missing in production.
 */
export const getRazorpayInstance = () => {
  const key_id = process.env.RAZORPAY_KEY_ID;
  const key_secret = process.env.RAZORPAY_KEY_SECRET;

  if (!key_id || !key_secret) {
    if (process.env.NODE_ENV === "production") {
      throw new Error(
        "Razorpay credentials (RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET) must be set in production environment."
      );
    }
    // Return dummy instance only for local test execution
    return new Razorpay({
      key_id: key_id || "rzp_test_placeholder",
      key_secret: key_secret || "rzp_secret_placeholder",
    });
  }

  return new Razorpay({
    key_id,
    key_secret,
  });
};

/**
 * Validates Razorpay and SMTP environment on server startup.
 * Logs whether configured without printing secrets.
 */
export const checkStartupServicesConfig = async () => {
  const key_id = process.env.RAZORPAY_KEY_ID;
  const key_secret = process.env.RAZORPAY_KEY_SECRET;
  const webhook_secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  const isProd = process.env.NODE_ENV === "production";

  console.log("--------------------------------------------------");
  console.log("  YOURTUBE PAYMENT & MAILER SERVICES STATUS");
  console.log("--------------------------------------------------");

  if (key_id && key_secret) {
    console.log("✅ Razorpay: Configured (Key ID is set)");
    if (!isProd && !key_id.startsWith("rzp_test_")) {
      console.warn("⚠️  WARNING: RAZORPAY_KEY_ID does not start with 'rzp_test_'. Ensure you are using Test Mode keys outside production!");
    }
  } else {
    console.log("ℹ️  Razorpay: Not configured (Set RAZORPAY_KEY_ID & RAZORPAY_KEY_SECRET in server/.env)");
  }

  if (webhook_secret) {
    console.log("✅ Razorpay Webhook: Secret is configured");
  } else {
    console.log("ℹ️  Razorpay Webhook: Secret not configured (Set RAZORPAY_WEBHOOK_SECRET)");
  }

  // Safe SMTP environment diagnostics
  logSMTPDiagnostics();

  if (isEmailConfigured()) {
    if (process.env.NODE_ENV !== "test") {
      await verifySMTPConnection();
    }
  } else {
    console.log("⚠️  Email Provider: Not configured (Set BREVO_API_KEY/BREVO_FROM_EMAIL on Render or SMTP_USER/SMTP_PASS locally)");
  }
  console.log("--------------------------------------------------");
};
