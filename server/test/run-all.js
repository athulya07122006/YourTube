import { spawn } from "child_process";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const testSuites = [
  "run-tests.js",
  "comments-moderation.test.js",
  "download-control.test.js",
  "subscription-razorpay.test.js",
  "theme-and-security.test.js",
  "watch-party.test.js",
  "subscribe-and-moderation.test.js",
  "final-independent-verification.test.js",
  "storage-dual-mode.test.js",
  "otp-verification-enhanced.test.js",
  "production-recovery.test.js",
  "translation-fallback.test.js",
  "video-deletion.test.js",
  "uploads-deletion-guard.test.js",
  "security-enforcement.test.js",
  "otp-delivery-regression.test.js",
];

async function runSuite(suiteFile) {
  return new Promise((resolve, reject) => {
    const fullPath = path.join(__dirname, suiteFile);
    console.log(`\n======================================================================`);
    console.log(`▶ RUNNING SUITE: ${suiteFile}`);
    console.log(`======================================================================`);

    const child = spawn(process.execPath, [fullPath], {
      stdio: "inherit",
      env: { ...process.env, NODE_ENV: "test" },
    });

    child.on("close", (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`Suite ${suiteFile} exited with code ${code}`));
      }
    });

    child.on("error", (err) => {
      reject(err);
    });
  });
}

async function main() {
  const startTime = Date.now();
  console.log(`\n🚀 Starting YourTube Test Runner: ${testSuites.length} test suites...\n`);

  for (let i = 0; i < testSuites.length; i++) {
    const suite = testSuites[i];
    await runSuite(suite);
    // Brief 250ms breathing room for socket / MongoDB memory cleanup on Windows
    await new Promise((r) => setTimeout(r, 250));
  }

  const durationSec = ((Date.now() - startTime) / 1000).toFixed(1);
  console.log(`\n======================================================================`);
  console.log(`🏆 ALL ${testSuites.length} BACKEND TEST SUITES PASSED CLEANLY IN ${durationSec}s!`);
  console.log(`======================================================================\n`);
}

main().catch((err) => {
  console.error(`\n❌ TEST RUNNER FAILURE:`, err.message);
  process.exit(1);
});
