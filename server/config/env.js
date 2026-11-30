import dotenv from "dotenv";
import path from "path";
import fs from "fs";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Canonical absolute path to server/.env
export const envPath = path.resolve(__dirname, "..", ".env");

if (fs.existsSync(envPath)) {
  const result = dotenv.config({ path: envPath });
  if (result.error) {
    console.error(`[Env] ❌ Failed to load environment configuration from ${envPath}:`, result.error.message);
  }
} else {
  // Fallback to process.cwd()
  dotenv.config();
}

/**
 * Validates that mandatory environment variables exist in production.
 * Prevents insecure startup with missing secrets.
 */
export const validateProductionEnv = () => {
  if (process.env.NODE_ENV !== "production") {
    return;
  }

  const mandatorySecrets = [
    { key: "DB_URL", desc: "MongoDB Connection URI" },
    { key: "DOWNLOAD_TOKEN_SECRET", desc: "Secret for video download JWT tokens" },
    { key: "RAZORPAY_KEY_ID", desc: "Razorpay Key ID" },
    { key: "RAZORPAY_KEY_SECRET", desc: "Razorpay Key Secret" },
    { key: "RAZORPAY_WEBHOOK_SECRET", desc: "Razorpay Webhook Secret" },
  ];

  const missing = [];
  for (const item of mandatorySecrets) {
    const val = process.env[item.key];
    if (!val || val.includes("<username>") || val.includes("<password>")) {
      missing.push(`${item.key} (${item.desc})`);
    }
  }

  // If R2 storage driver is requested in production, enforce R2 credentials
  if (process.env.STORAGE_DRIVER === "r2") {
    const r2Secrets = [
      { key: "R2_ACCOUNT_ID", desc: "Cloudflare R2 Account ID" },
      { key: "R2_ACCESS_KEY_ID", desc: "Cloudflare R2 Access Key ID" },
      { key: "R2_SECRET_ACCESS_KEY", desc: "Cloudflare R2 Secret Access Key" },
      { key: "R2_BUCKET_NAME", desc: "Cloudflare R2 Bucket Name" },
    ];
    for (const item of r2Secrets) {
      const val = process.env[item.key];
      if (!val) {
        missing.push(`${item.key} (${item.desc})`);
      }
    }
  }

  if (missing.length > 0) {
    const errMsg = `[FATAL] Server cannot start in production due to missing or invalid mandatory environment configuration:\n - ${missing.join("\n - ")}`;
    console.error(errMsg);
    throw new Error(errMsg);
  }
};

export default process.env;
