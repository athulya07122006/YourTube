import "../config/env.js";
import nodemailer from "nodemailer";
import { generateInvoicePdfBuffer } from "./invoicePdf.js";
import { PLANS } from "../config/plans.js";

let etherealAccount = null;
let cachedTransporter = null;
let cachedConfigKey = null;

/**
 * Returns a sanitized FROM address ensuring compliance with Gmail's sender guidelines.
 * Keeps any custom display name while ensuring the email envelope strictly matches the authenticated user.
 */
export const getSanitizedFromAddress = () => {
  const smtpUser = process.env.SMTP_USER ? process.env.SMTP_USER.trim() : "";
  const rawFrom = process.env.EMAIL_FROM ? process.env.EMAIL_FROM.trim() : "";

  if (smtpUser) {
    if (rawFrom.includes("<") && rawFrom.includes(">")) {
      const match = rawFrom.match(/^([^<]*)\s*<([^>]+)>/);
      const displayName = (match && match[1].trim()) || "YourTube";
      return `"${displayName}" <${smtpUser}>`;
    }
    if (rawFrom && !rawFrom.includes("@")) {
      return `"${rawFrom}" <${smtpUser}>`;
    }
    return `"YourTube" <${smtpUser}>`;
  }

  return rawFrom || "YourTube <no-reply@yourtube.com>";
};

const stripSurroundingQuotes = (value = "") => {
  const trimmed = String(value || "").trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
};

const maskEmailForLog = (email = "") => {
  const trimmed = String(email || "").trim().toLowerCase();
  const [local, domain] = trimmed.split("@");
  if (!local || !domain) return "[invalid-email]";
  const prefix = local.slice(0, Math.min(2, local.length));
  return `${prefix}***@${domain}`;
};

/**
 * Extracts a bare email address from either "Name <email>" or "email".
 * Safely strips surrounding quotes commonly added in deployment dashboards.
 */
const extractBareEmail = (value = "") => {
  const unquoted = stripSurroundingQuotes(value);
  if (!unquoted) return "";
  const match = unquoted.match(/<([^>]+)>/);
  const candidate = stripSurroundingQuotes(match ? match[1] : unquoted);
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(candidate) ? candidate : "";
};

/**
 * Checks whether Brevo Transactional Email API key is configured.
 */
export const isBrevoConfigured = () => {
  return Boolean(stripSurroundingQuotes(process.env.BREVO_API_KEY));
};

/**
 * Resolves the verified Brevo sender identity from BREVO_FROM_EMAIL / BREVO_FROM_NAME.
 * Never falls back to any restricted third-party sandbox address.
 */
export const getBrevoSender = () => {
  const email =
    extractBareEmail(process.env.BREVO_FROM_EMAIL) ||
    extractBareEmail(process.env.EMAIL_FROM) ||
    extractBareEmail(process.env.SMTP_USER);

  const rawName = stripSurroundingQuotes(process.env.BREVO_FROM_NAME);
  const name = rawName || "YourTube";

  return { email, name };
};

/**
 * Returns true when running in production or on Render where outbound SMTP is blocked.
 */
const isProductionMailRuntime = () => {
  return process.env.NODE_ENV === "production" || process.env.RENDER === "true";
};

/**
 * Safe startup diagnostics: logs status of email configuration keys without printing secrets.
 */
export const logSMTPDiagnostics = () => {
  const brevoConfigured = isBrevoConfigured();
  const brevoSender = getBrevoSender();
  const host = process.env.SMTP_HOST || "smtp.gmail.com";
  const port = process.env.SMTP_PORT || "465";
  const secure = process.env.SMTP_SECURE !== undefined ? process.env.SMTP_SECURE : (port === "465" ? "true" : "false");
  const user = process.env.SMTP_USER ? process.env.SMTP_USER.trim() : "";
  const pass = process.env.SMTP_PASS ? process.env.SMTP_PASS.trim() : "";
  const cleanedPass = pass.replace(/\s+/g, "");
  const from = process.env.EMAIL_FROM ? process.env.EMAIL_FROM.trim() : "";

  console.log("--------------------------------------------------");
  console.log("  YOURTUBE EMAIL CONFIGURATION DIAGNOSTICS");
  console.log("--------------------------------------------------");
  console.log(`  BREVO_API_KEY:    ${brevoConfigured ? "[PRESENT] (Protected, HTTPS API port 443 active)" : "Not set"}`);
  if (brevoConfigured) {
    console.log(`  BREVO_FROM_EMAIL: ${brevoSender.email || "MISSING (Set BREVO_FROM_EMAIL)"}`);
    console.log(`  BREVO_FROM_NAME:  ${brevoSender.name}`);
  }
  console.log(`  SMTP_HOST:        ${host} (Detected)`);
  console.log(`  SMTP_PORT:        ${port} (Detected)`);
  console.log(`  SMTP_SECURE:      ${secure} (Detected)`);
  console.log(`  SMTP_USER:        ${user ? `${user} (Detected)` : "MISSING (Not set in server/.env)"}`);
  console.log(`  SMTP_PASS:        ${pass ? `[PRESENT - length: ${pass.length} chars (${cleanedPass.length} without spaces)] (Protected, never printed)` : "MISSING (Not set in server/.env)"}`);
  console.log(`  EMAIL_FROM:       ${from ? `${from} (Detected)` : "Not explicitly set (will default to authenticated sender)"}`);
  console.log("--------------------------------------------------");
};

/**
 * Resets the cached transporter (useful in tests or when credentials change dynamically)
 */
export const resetMailerCache = () => {
  cachedTransporter = null;
  cachedConfigKey = null;
};

/**
 * Checks whether real SMTP credentials are provided in environment variables.
 */
export const isSMTPConfigured = () => {
  const user = process.env.SMTP_USER ? process.env.SMTP_USER.trim() : "";
  const pass = process.env.SMTP_PASS ? process.env.SMTP_PASS.trim() : "";
  return Boolean(user && pass);
};

/**
 * Checks whether an active email provider is configured for the current runtime.
 * In production/Render, only Brevo HTTPS API is permitted (Gmail SMTP is disabled).
 */
export const isEmailConfigured = () => {
  if (isBrevoConfigured()) {
    return Boolean(getBrevoSender().email);
  }
  if (isProductionMailRuntime()) {
    return false;
  }
  return isSMTPConfigured();
};

/**
 * Dispatches transactional email over HTTPS via Brevo Transactional Email API v3.
 */
export const sendViaBrevo = async ({ to, subject, html, text, attachments = [] }) => {
  const apiKey = stripSurroundingQuotes(process.env.BREVO_API_KEY);
  if (!apiKey) {
    return {
      success: false,
      configured: false,
      provider: "brevo",
      status: "not_configured",
      error: "BREVO_API_KEY is not configured.",
    };
  }

  const sender = getBrevoSender();
  if (!sender.email) {
    return {
      success: false,
      configured: false,
      provider: "brevo",
      status: "not_configured",
      error: "BREVO_FROM_EMAIL is not configured with a valid verified sender email.",
    };
  }

  const recipients = (Array.isArray(to) ? to : [to])
    .filter(Boolean)
    .map((entry) => {
      if (typeof entry === "string") {
        const cleanEmail = extractBareEmail(entry);
        return cleanEmail ? { email: cleanEmail } : null;
      }
      if (entry && typeof entry.email === "string") {
        const cleanEmail = extractBareEmail(entry.email);
        return cleanEmail ? { ...entry, email: cleanEmail } : null;
      }
      return null;
    })
    .filter(Boolean);

  if (recipients.length === 0) {
    return {
      success: false,
      configured: true,
      provider: "brevo",
      status: "failed",
      error: "Recipient email is missing.",
    };
  }

  const payload = {
    sender: {
      email: sender.email,
      name: sender.name,
    },
    to: recipients,
    subject,
    htmlContent: html,
    ...(text ? { textContent: text } : {}),
    ...(attachments.length > 0
      ? {
          attachment: attachments.map((att) => ({
            name: att.filename,
            content: Buffer.isBuffer(att.content)
              ? att.content.toString("base64")
              : Buffer.from(att.content).toString("base64"),
          })),
        }
      : {}),
  };

  try {
    const response = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: {
        "api-key": apiKey,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15000),
    });

    const data = await response.json().catch(() => ({}));
    const messageId = data?.messageId || (Array.isArray(data?.messageIds) ? data.messageIds[0] : null);

    if (!response.ok || !messageId) {
      const errDetail = data?.message || data?.code || `HTTP ${response.status}`;
      console.error(`[Mailer] ❌ Brevo HTTPS API error (${response.status}): ${errDetail}`);
      return {
        success: false,
        configured: true,
        provider: "brevo",
        status: "failed",
        statusCode: response.status,
        error: `Brevo API rejected delivery: ${errDetail}`,
      };
    }

    console.log(`[Mailer] ✅ Email accepted by Brevo HTTPS API for ${recipients.map((r) => r.email).join(", ")}. Message ID: ${messageId}`);
    return {
      success: true,
      configured: true,
      provider: "brevo",
      messageId,
      providerResponse: `Brevo Accepted (${messageId})`,
    };
  } catch (err) {
    console.error(`[Mailer] ❌ Brevo HTTPS API request failed: ${err.message}`);
    return {
      success: false,
      configured: true,
      provider: "brevo",
      status: "failed",
      error: err.message,
    };
  }
};

/**
 * Unified email dispatcher:
 * - Uses Brevo HTTPS API whenever BREVO_API_KEY is configured.
 * - Never attempts Gmail SMTP in production / Render runtime (outbound SMTP ports are blocked).
 * - Uses local Gmail SMTP (Nodemailer) in local development or Ethereal in test mode.
 */
const dispatchTransactionalEmail = async ({ to, subject, html, text, attachments = [] }) => {
  if (isBrevoConfigured()) {
    return await sendViaBrevo({ to, subject, html, text, attachments });
  }

  if (isProductionMailRuntime()) {
    return {
      success: false,
      configured: false,
      status: "not_configured",
      error: "Brevo transactional email is not configured (set BREVO_API_KEY and BREVO_FROM_EMAIL in production).",
    };
  }

  const transportInfo = await getMailerTransport();
  if (!transportInfo.configured && !transportInfo.isTest) {
    return {
      success: false,
      configured: false,
      status: "not_configured",
      error: "Email provider is not configured (set BREVO_API_KEY/BREVO_FROM_EMAIL or local SMTP credentials).",
    };
  }

  const fromAddress = getSanitizedFromAddress();
  console.log(`[Mailer] Connecting to ${transportInfo.host}:${transportInfo.port} to send email to ${to}...`);

  const info = await transportInfo.transporter.sendMail({
    from: fromAddress,
    to,
    subject,
    html,
    ...(text ? { text } : {}),
    ...(attachments.length > 0 ? { attachments } : {}),
  });

  let previewUrl = null;
  if (transportInfo.isTest && info.messageId) {
    previewUrl = nodemailer.getTestMessageUrl(info);
  }

  console.log(`[Mailer] ✅ Email accepted by ${transportInfo.host}. Message ID: ${info.messageId}`);

  return {
    success: true,
    configured: transportInfo.configured,
    provider: transportInfo.host,
    messageId: info.messageId,
    providerResponse: info.response || "Accepted",
    previewUrl,
  };
};

/**
 * Returns a configured nodemailer transport instance based on environment variables.
 * Enforces REAL SMTP in development and production modes:
 * DOES NOT silently fall back to Ethereal mock or streamTransport when credentials are missing.
 */
export const getMailerTransport = async () => {
  const host = (process.env.SMTP_HOST || "smtp.gmail.com").trim();
  const port = parseInt(process.env.SMTP_PORT || "465", 10);
  const user = process.env.SMTP_USER ? process.env.SMTP_USER.trim() : null;
  const rawPass = process.env.SMTP_PASS ? process.env.SMTP_PASS.trim() : null;

  // Clean password (strip spaces if user pasted Google App Password formatted with spaces)
  const pass = rawPass ? rawPass.replace(/\s+/g, "") : null;

  // Determine secure setting: if explicitly set in .env, honor it; otherwise true for port 465
  const isSecure =
    process.env.SMTP_SECURE !== undefined
      ? process.env.SMTP_SECURE === "true" || process.env.SMTP_SECURE === "1"
      : port === 465;

  const currentKey = `${host}:${port}:${isSecure}:${user || "none"}:${pass ? "set" : "none"}`;

  // 1. If real credentials are provided, use real SMTP transporter
  if (user && pass) {
    if (cachedTransporter && cachedConfigKey === currentKey) {
      return {
        transporter: cachedTransporter,
        isTest: false,
        host,
        port,
        user,
        configured: true,
      };
    }

    cachedTransporter = nodemailer.createTransport({
      host,
      port,
      secure: isSecure,
      auth: { user, pass },
      connectionTimeout: 10000, // 10s connection timeout
      greetingTimeout: 10000,
      socketTimeout: 15000,
    });
    cachedConfigKey = currentKey;

    return {
      transporter: cachedTransporter,
      isTest: false,
      host,
      port,
      user,
      configured: true,
    };
  }

  // 2. If credentials are missing in normal development/production mode, DO NOT silently fake delivery
  if (process.env.NODE_ENV !== "test") {
    return {
      transporter: null,
      isTest: false,
      host,
      port,
      user: null,
      configured: false,
      error: "SMTP credentials (SMTP_USER or SMTP_PASS) are not configured in server/.env.",
    };
  }

  // 3. ONLY in automated test mode (NODE_ENV === 'test'), permit Ethereal test mock
  if (cachedTransporter && cachedConfigKey === "test-mock") {
    return {
      transporter: cachedTransporter,
      isTest: true,
      host: "smtp.ethereal.email",
      port: 587,
      user: etherealAccount?.user || "mock@ethereal",
      configured: false,
    };
  }

  if (!etherealAccount) {
    try {
      etherealAccount = await nodemailer.createTestAccount();
    } catch (err) {
      cachedTransporter = nodemailer.createTransport({
        streamTransport: true,
        newline: "unix",
        buffer: true,
      });
      cachedConfigKey = "test-mock";
      return {
        transporter: cachedTransporter,
        isTest: true,
        host: "memory",
        port: 0,
        user: "mock@memory",
        configured: false,
      };
    }
  }

  cachedTransporter = nodemailer.createTransport({
    host: "smtp.ethereal.email",
    port: 587,
    secure: false,
    auth: {
      user: etherealAccount.user,
      pass: etherealAccount.pass,
    },
    connectionTimeout: 10000,
    socketTimeout: 15000,
  });
  cachedConfigKey = "test-mock";

  return {
    transporter: cachedTransporter,
    isTest: true,
    host: "smtp.ethereal.email",
    port: 587,
    user: etherealAccount.user,
    configured: false,
  };
};

/**
 * Verifies SMTP connection and authentication.
 * Returns diagnostic object and logs result safely without leaking credentials.
 */
export const verifySMTPConnection = async () => {
  try {
    if (isBrevoConfigured()) {
      const sender = getBrevoSender();
      if (!sender.email) {
        console.warn("[Mailer] ⚠️ BREVO_API_KEY is set, but BREVO_FROM_EMAIL is missing.");
        return {
          verified: false,
          isTest: false,
          configured: false,
          provider: "brevo",
          error: "BREVO_FROM_EMAIL is not configured.",
        };
      }
      console.log(`[Mailer] ✅ Email delivery configured via Brevo HTTPS API (from: "${sender.name}" <${sender.email}>)`);
      return {
        verified: true,
        isTest: false,
        configured: true,
        provider: "brevo",
        user: sender.email,
      };
    }

    if (isProductionMailRuntime()) {
      console.warn("[Mailer] ⚠️ Brevo HTTPS API not configured in production (set BREVO_API_KEY and BREVO_FROM_EMAIL; Gmail SMTP is disabled in Render production).");
      return {
        verified: false,
        isTest: false,
        configured: false,
        error: "BREVO_API_KEY is not configured in production.",
      };
    }

    const transportInfo = await getMailerTransport();

    if (!transportInfo.configured) {
      if (transportInfo.isTest) {
        return {
          verified: true,
          isTest: true,
          configured: false,
          provider: "ethereal",
          message: "Using Ethereal mock account for automated test mode.",
        };
      }
      console.warn("[Mailer] ⚠️ Email provider not configured (set BREVO_API_KEY/BREVO_FROM_EMAIL for production or SMTP_USER/SMTP_PASS locally).");
      return {
        verified: false,
        isTest: false,
        configured: false,
        error: "Email provider is not configured.",
      };
    }

    await transportInfo.transporter.verify();
    console.log(`[Mailer] ✅ Real SMTP connection & authentication verified successfully (${transportInfo.host}:${transportInfo.port}, user: ${transportInfo.user})`);
    return {
      verified: true,
      isTest: false,
      configured: true,
      provider: transportInfo.host,
      user: transportInfo.user,
      port: transportInfo.port,
    };
  } catch (err) {
    console.error(`[Mailer] ❌ Real SMTP connection verification failed: ${err.message}`);
    return {
      verified: false,
      isTest: false,
      configured: true,
      error: err.message,
    };
  }
};

/**
 * Sends a confirmation email with PDF invoice attached to the authenticated user.
 * Dispatches through REAL SMTP when configured; returns clear diagnostic status if not configured or failed.
 */
export const sendSubscriptionInvoiceEmail = async (payment, user) => {
  try {
    // 1. Validate recipient email derived directly from MongoDB user record
    const toEmail = user?.email ? String(user.email).trim().toLowerCase() : null;
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    if (!toEmail || !emailRegex.test(toEmail)) {
      console.warn(`[Mailer] ⚠️ Cannot send email: invalid or missing recipient email for user ID: ${user?._id || "unknown"}`);
      return {
        success: false,
        configured: isEmailConfigured(),
        status: "failed",
        error: "Recipient user email is missing or invalid in database.",
        recipientEmail: toEmail || null,
      };
    }

    console.log(`[Mailer] Step 1/4: Recipient email resolved from database: ${toEmail} (User ID: ${user._id})`);

    // 2. Check if email provider (Brevo HTTPS API or local SMTP / test mock) is available
    if (!isEmailConfigured() && process.env.NODE_ENV !== "test") {
      console.warn(`[Mailer] ⚠️ Email provider not configured. Real email delivery skipped for recipient: ${toEmail}`);
      return {
        success: false,
        configured: false,
        status: "not_configured",
        error: "Email provider is not configured (set BREVO_API_KEY/BREVO_FROM_EMAIL or local SMTP credentials).",
        recipientEmail: toEmail,
      };
    }

    // 3. Prepare plan and invoice metadata
    const planKey = payment.plan?.toLowerCase() || "bronze";
    const planConfig = PLANS[planKey] || PLANS.bronze;
    const amountINR = (payment.amount / 100).toFixed(2);
    const invoiceNumber = payment.invoiceNumber || "YT-INV-TEMP";
    const transactionId = payment.razorpayPaymentId || payment._id.toString();

    const paymentDateStr = payment.paidAt
      ? new Date(payment.paidAt).toLocaleDateString("en-IN", {
          year: "numeric",
          month: "short",
          day: "numeric",
        })
      : new Date().toLocaleDateString("en-IN");

    const startDateStr = payment.planStartedAt
      ? new Date(payment.planStartedAt).toLocaleDateString("en-IN", {
          year: "numeric",
          month: "short",
          day: "numeric",
        })
      : paymentDateStr;

    const expiryDateStr = payment.planExpiresAt
      ? new Date(payment.planExpiresAt).toLocaleDateString("en-IN", {
          year: "numeric",
          month: "short",
          day: "numeric",
        })
      : new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toLocaleDateString("en-IN");

    const displayName = user?.name || user?.channelname || "Subscriber";

    // 4. Generate genuine PDF invoice buffer
    console.log(`[Mailer] Step 2/4: Generating PDF invoice buffer for invoice ${invoiceNumber}...`);
    const pdfBuffer = await generateInvoicePdfBuffer(payment, user);
    console.log(`[Mailer] Step 2/4: PDF invoice buffer generated successfully (${pdfBuffer.length} bytes).`);

    // 5. Construct professional HTML email body per Phase 5
    const htmlBody = `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>YourTube Premium Activated</title>
        <style>
          body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f9fafb; margin: 0; padding: 20px; color: #111827; }
          .container { max-width: 600px; margin: 0 auto; background-color: #ffffff; border-radius: 12px; overflow: hidden; border: 1px solid #e5e7eb; box-shadow: 0 4px 6px rgba(0,0,0,0.05); }
          .header { background: linear-gradient(135deg, #dc2626, #b91c1c); padding: 32px 24px; text-align: center; color: #ffffff; }
          .header h1 { margin: 0; font-size: 26px; font-weight: 800; letter-spacing: -0.5px; }
          .header p { margin: 8px 0 0; opacity: 0.95; font-size: 14px; }
          .content { padding: 32px 24px; }
          .greeting { font-size: 16px; margin-bottom: 16px; }
          .plan-box { background: linear-gradient(180deg, #fef2f2, #fff); border: 1.5px solid #fecaca; border-radius: 10px; padding: 20px; margin: 24px 0; }
          .plan-badge { display: inline-block; background-color: #dc2626; color: #ffffff; font-size: 11px; font-weight: 700; text-transform: uppercase; padding: 3px 8px; border-radius: 9999px; letter-spacing: 0.5px; margin-bottom: 8px; }
          .plan-name { font-size: 22px; font-weight: 800; color: #991b1b; }
          .plan-price { font-size: 28px; font-weight: 800; color: #111827; margin: 4px 0 16px; }
          .benefits-title { font-size: 13px; font-weight: 700; color: #374151; margin-bottom: 8px; text-transform: uppercase; letter-spacing: 0.5px; }
          .features { list-style: none; padding: 0; margin: 0; font-size: 13px; color: #4b5563; }
          .features li { padding: 5px 0; display: flex; align-items: center; }
          .features li:before { content: "✓"; color: #16a34a; font-weight: bold; margin-right: 8px; }
          .meta-table { width: 100%; border-collapse: collapse; margin: 24px 0; font-size: 13px; background-color: #f9fafb; border-radius: 8px; overflow: hidden; border: 1px solid #f3f4f6; }
          .meta-table td { padding: 10px 16px; border-bottom: 1px solid #e5e7eb; }
          .meta-table tr:last-child td { border-bottom: none; }
          .meta-table td:first-child { color: #6b7280; font-weight: 500; }
          .meta-table td:last-child { text-align: right; font-weight: 600; color: #111827; }
          .invoice-notice { background-color: #ecfdf5; border: 1px solid #a7f3d0; border-radius: 8px; padding: 12px 16px; font-size: 13px; color: #065f46; margin-top: 20px; }
          .footer { background-color: #f9fafb; padding: 24px; text-align: center; font-size: 12px; color: #9ca3af; border-top: 1px solid #e5e7eb; }
        </style>
      </head>
      <body>
        <div class="container">
          <div class="header">
            <h1>YourTube Premium</h1>
            <p>Payment Confirmation & Subscription Invoice</p>
          </div>
          <div class="content">
            <p class="greeting">Hello <strong>${displayName}</strong>,</p>
            <p>We are delighted to confirm that your <strong>YourTube ${planConfig.name}</strong> subscription has been successfully activated. Your payment of <strong>₹${amountINR}</strong> was received and verified.</p>
            
            <div class="plan-box">
              <span class="plan-badge">Activated Tier</span>
              <div class="plan-name">${planConfig.name} Plan (30 Days)</div>
              <div class="plan-price">₹${amountINR}</div>
              <div class="benefits-title">Your Active Premium Benefits:</div>
              <ul class="features">
                ${planConfig.features.map((f) => `<li>${f}</li>`).join("")}
              </ul>
            </div>

            <table class="meta-table">
              <tr>
                <td>Invoice Number</td>
                <td style="font-family: monospace; font-weight: bold;">${invoiceNumber}</td>
              </tr>
              <tr>
                <td>Transaction / Payment ID</td>
                <td style="font-family: monospace;">${transactionId}</td>
              </tr>
              <tr>
                <td>Payment Date</td>
                <td>${paymentDateStr}</td>
              </tr>
              <tr>
                <td>Subscription Start Date</td>
                <td>${startDateStr}</td>
              </tr>
              <tr>
                <td>Subscription Expiry Date</td>
                <td>${expiryDateStr}</td>
              </tr>
              <tr>
                <td>Payment Method</td>
                <td>${(payment.method || "card").toUpperCase()}</td>
              </tr>
              <tr>
                <td>Payment Status</td>
                <td style="color: #16a34a; font-weight: bold;">COMPLETED</td>
              </tr>
            </table>

            <div class="invoice-notice">
              📎 <strong>PDF Tax Invoice Attached:</strong> Your official tax invoice (<strong>YourTube_Invoice_${transactionId}.pdf</strong>) has been generated and attached to this email. You can also view or download it anytime from your <a href="${process.env.CLIENT_URL || "http://localhost:3000"}/billing" style="color: #047857; font-weight: bold; text-decoration: underline;">Billing & Invoices</a> dashboard.
            </div>
          </div>
          <div class="footer">
            &copy; ${new Date().getFullYear()} YourTube Media Private Limited. All rights reserved.<br>
            This is an automated confirmation email. For support, visit your account dashboard.
          </div>
        </div>
      </body>
      </html>
    `;

    // 6. Dispatch via Brevo HTTPS API (when BREVO_API_KEY is set) or local Nodemailer SMTP
    console.log(`[Mailer] Step 3/4: Dispatching subscription invoice email to ${toEmail}...`);
    const dispatchResult = await dispatchTransactionalEmail({
      to: toEmail,
      subject: "YourTube Premium Subscription Activated – Payment Confirmation",
      html: htmlBody,
      attachments: [
        {
          filename: `YourTube_Invoice_${transactionId}.pdf`,
          content: pdfBuffer,
          contentType: "application/pdf",
        },
      ],
    });

    if (!dispatchResult.success) {
      return {
        success: false,
        configured: dispatchResult.configured ?? isEmailConfigured(),
        status: dispatchResult.status || "failed",
        error: dispatchResult.error || "Email provider failed to accept message.",
        recipientEmail: toEmail,
      };
    }

    if (dispatchResult.previewUrl) {
      console.log(`[Mailer] 🔗 Test message preview URL: ${dispatchResult.previewUrl}`);
    }

    return {
      success: true,
      configured: dispatchResult.configured,
      status: "sent",
      messageId: dispatchResult.messageId,
      providerResponse: dispatchResult.providerResponse,
      previewUrl: dispatchResult.previewUrl || null,
      recipientEmail: toEmail,
    };
  } catch (err) {
    console.error(`[Mailer] ❌ Error delivering subscription invoice email to ${user?.email || "unknown"}: ${err.message}`);
    return {
      success: false,
      configured: isEmailConfigured(),
      status: "failed",
      error: err.message,
      recipientEmail: user?.email || null,
    };
  }
};

/**
 * Diagnostic test email sender: transmits a real test message to verify genuine delivery.
 */
export const sendDiagnosticTestEmail = async (recipientEmail) => {
  try {
    const to = recipientEmail || process.env.SMTP_USER;
    if (!to) {
      return {
        success: false,
        error: "No recipient email address specified.",
      };
    }

    const brevoSender = getBrevoSender();
    const activeProvider = isBrevoConfigured()
      ? "Brevo HTTPS API"
      : `${process.env.SMTP_HOST || "smtp.gmail.com"}:${process.env.SMTP_PORT || "465"}`;
    const activeSender = isBrevoConfigured()
      ? `"${brevoSender.name}" <${brevoSender.email}>`
      : getSanitizedFromAddress();

    const dispatchResult = await dispatchTransactionalEmail({
      to,
      subject: "YourTube - Email Delivery Verification Test",
      text: `Hello!\n\nThis is a verified test email sent from YourTube via ${activeProvider}.\n\nTimestamp: ${new Date().toISOString()}\nSender: ${activeSender}\nRecipient: ${to}\n`,
      html: `
        <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; padding: 24px; border: 1px solid #e5e7eb; border-radius: 12px; max-width: 520px; margin: 0 auto; background: #ffffff;">
          <div style="border-bottom: 2px solid #dc2626; padding-bottom: 12px; margin-bottom: 16px;">
            <h2 style="color: #dc2626; margin: 0; font-size: 22px;">YourTube Delivery Verification</h2>
            <p style="margin: 4px 0 0; color: #6b7280; font-size: 13px;">Transactional Email Genuine Dispatch Confirmation</p>
          </div>
          <p style="font-size: 14px; color: #374151; line-height: 1.5;">This email confirms that <strong>${activeProvider}</strong> is authenticated and actively delivering transactional emails from YourTube.</p>
          <table style="width: 100%; border-collapse: collapse; font-size: 13px; margin: 20px 0; background: #f9fafb; border-radius: 8px; overflow: hidden; border: 1px solid #f3f4f6;">
            <tr><td style="padding: 10px 14px; border-bottom: 1px solid #e5e7eb; color: #6b7280;">Provider</td><td style="padding: 10px 14px; border-bottom: 1px solid #e5e7eb; font-weight: bold; text-align: right;">${activeProvider}</td></tr>
            <tr><td style="padding: 10px 14px; border-bottom: 1px solid #e5e7eb; color: #6b7280;">Sender</td><td style="padding: 10px 14px; border-bottom: 1px solid #e5e7eb; font-weight: bold; text-align: right;">${activeSender}</td></tr>
            <tr><td style="padding: 10px 14px; border-bottom: 1px solid #e5e7eb; color: #6b7280;">Recipient</td><td style="padding: 10px 14px; border-bottom: 1px solid #e5e7eb; font-weight: bold; text-align: right;">${to}</td></tr>
            <tr><td style="padding: 10px 14px; color: #6b7280;">Timestamp</td><td style="padding: 10px 14px; font-weight: bold; text-align: right;">${new Date().toLocaleString("en-IN")}</td></tr>
          </table>
          <div style="background-color: #ecfdf5; border: 1px solid #a7f3d0; border-radius: 6px; padding: 10px 14px; font-size: 13px; color: #065f46; font-weight: 600;">
            ✓ Provider Accepted and Transmitted
          </div>
        </div>
      `,
    });

    if (!dispatchResult.success) {
      return {
        success: false,
        error: dispatchResult.error || "Failed to send diagnostic email.",
      };
    }

    return {
      success: true,
      messageId: dispatchResult.messageId,
      response: dispatchResult.providerResponse,
      recipientEmail: to,
      provider: dispatchResult.provider,
    };
  } catch (err) {
    console.error(`[Mailer] ❌ Error sending test email: ${err.message}`);
    return {
      success: false,
      error: err.message,
    };
  }
};

/**
 * Sends a security OTP verification email for unrecognized device or location login.
 */
export const sendSecurityOtpEmail = async ({
  toEmail,
  otp,
  userName = "User",
  deviceName = "Web Browser",
  city = "Unknown City",
  state = "Unknown State",
  country = "India",
  expiryMinutes = 5,
}) => {
  const normalizedRecipient = extractBareEmail(toEmail);
  try {
    if (!normalizedRecipient) {
      return {
        success: false,
        configured: isEmailConfigured(),
        status: "invalid_recipient",
        error: "Valid recipient email address is required.",
      };
    }

    if (!isEmailConfigured() && process.env.NODE_ENV !== "test") {
      const brevoKeySet = isBrevoConfigured();
      return {
        success: false,
        configured: false,
        status: "not_configured",
        error: brevoKeySet
          ? "BREVO_FROM_EMAIL is missing or invalid."
          : "Email provider is not configured (set BREVO_API_KEY and BREVO_FROM_EMAIL).",
      };
    }

    const locationString = [city, state, country].filter(Boolean).join(", ");

    const htmlBody = `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>YourTube Login Verification Code</title>
        <style>
          body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f9fafb; margin: 0; padding: 20px; color: #111827; }
          .container { max-width: 540px; margin: 0 auto; background-color: #ffffff; border-radius: 12px; overflow: hidden; border: 1px solid #e5e7eb; box-shadow: 0 4px 6px rgba(0,0,0,0.05); }
          .header { background: linear-gradient(135deg, #dc2626, #b91c1c); padding: 28px 24px; text-align: center; color: #ffffff; }
          .header h1 { margin: 0; font-size: 24px; font-weight: 800; letter-spacing: -0.5px; }
          .header p { margin: 6px 0 0; opacity: 0.95; font-size: 13px; }
          .content { padding: 28px 24px; }
          .otp-box { background-color: #fef2f2; border: 2px dashed #f87171; border-radius: 12px; padding: 20px; text-align: center; margin: 24px 0; }
          .otp-code { font-family: 'Courier New', Courier, monospace; font-size: 36px; font-weight: 800; letter-spacing: 8px; color: #dc2626; margin: 6px 0; }
          .meta-table { width: 100%; border-collapse: collapse; margin: 20px 0; font-size: 13px; background-color: #f9fafb; border-radius: 8px; overflow: hidden; border: 1px solid #f3f4f6; }
          .meta-table td { padding: 9px 14px; border-bottom: 1px solid #e5e7eb; }
          .meta-table tr:last-child td { border-bottom: none; }
          .meta-table td:first-child { color: #6b7280; font-weight: 500; }
          .meta-table td:last-child { text-align: right; font-weight: 600; color: #111827; }
          .warning-box { background-color: #fffbeb; border: 1px solid #fef3c7; border-left: 4px solid #f59e0b; padding: 12px 16px; border-radius: 6px; font-size: 12px; color: #92400e; margin-top: 20px; }
          .footer { background-color: #f9fafb; padding: 20px; text-align: center; font-size: 12px; color: #9ca3af; border-top: 1px solid #e5e7eb; }
        </style>
      </head>
      <body>
        <div class="container">
          <div class="header">
            <h1>YourTube Security</h1>
            <p>Adaptive Login Verification</p>
          </div>
          <div class="content">
            <p>Hello <strong>${userName}</strong>,</p>
            <p>A sign-in attempt was detected from a <strong>new device or location</strong>. To ensure your account security, please enter the one-time verification code below:</p>
            
            <div class="otp-box">
              <div style="font-size: 11px; text-transform: uppercase; color: #991b1b; font-weight: 700; letter-spacing: 1px;">Your One-Time Passcode</div>
              <div class="otp-code">${otp}</div>
              <div style="font-size: 12px; color: #6b7280;">Valid for <strong>${expiryMinutes} minutes</strong> (do not share with anyone)</div>
            </div>

            <p style="font-size: 13px; font-weight: 600; margin-bottom: 6px;">Sign-In Attempt Details:</p>
            <table class="meta-table">
              <tr>
                <td>Device / Browser</td>
                <td>${deviceName}</td>
              </tr>
              <tr>
                <td>Approximate Location</td>
                <td>${locationString}</td>
              </tr>
              <tr>
                <td>Timestamp (IST)</td>
                <td>${new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}</td>
              </tr>
            </table>

            <div class="warning-box">
              ⚠️ <strong>Security Notice:</strong> If you did not attempt this sign-in, someone may be attempting to access your account. Please change your password immediately and review your active sessions.
            </div>
          </div>
          <div class="footer">
            &copy; ${new Date().getFullYear()} YourTube Media Private Limited. All rights reserved.<br>
            Automated security notification — do not reply.
          </div>
        </div>
      </body>
      </html>
    `;

    const dispatchResult = await dispatchTransactionalEmail({
      to: normalizedRecipient,
      subject: `YourTube Security: ${otp} is your verification code`,
      html: htmlBody,
    });

    if (!dispatchResult.success) {
      return {
        success: false,
        configured: dispatchResult.configured !== false,
        status: dispatchResult.status || "failed",
        statusCode: dispatchResult.statusCode,
        error: dispatchResult.error || "Failed to send OTP email.",
        recipientEmail: normalizedRecipient,
      };
    }

    console.log(
      `[Mailer] ✅ Security OTP email accepted by provider for ${maskEmailForLog(normalizedRecipient)}. Message ID: ${dispatchResult.messageId}`
    );

    return {
      success: true,
      messageId: dispatchResult.messageId,
      response: dispatchResult.providerResponse,
      recipientEmail: normalizedRecipient,
      provider: dispatchResult.provider,
    };
  } catch (error) {
    console.error(
      `[Mailer] ❌ Error sending security OTP email to ${maskEmailForLog(normalizedRecipient || toEmail)}:`,
      error.message
    );
    return {
      success: false,
      status: "failed",
      error: error.message,
    };
  }
};
