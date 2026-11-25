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

export default process.env;
