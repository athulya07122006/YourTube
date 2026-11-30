import assert from "assert";
import fs from "fs";
import path from "path";
import os from "os";
import crypto from "crypto";
import {
  isR2Configured,
  getStorageDriver,
  uploadVideoFile,
  streamVideo,
  streamDownload,
  getUploadDirectory,
} from "../services/storageService.js";
import { getIceServers } from "../controllers/watchParty.js";

console.log("==================================================");
console.log("   YOURTUBE STORAGE & WEBRTC SECURITY TESTS       ");
console.log("==================================================");

const runTests = async () => {
  // Test 1: Storage Driver Resolution
  console.log("\n👉 [1/6] Testing Storage Driver Auto-Detection...");
  const originalEnv = { ...process.env };

  delete process.env.STORAGE_DRIVER;
  delete process.env.R2_ACCOUNT_ID;
  delete process.env.R2_ACCESS_KEY_ID;
  delete process.env.R2_SECRET_ACCESS_KEY;
  delete process.env.R2_BUCKET_NAME;

  assert.strictEqual(isR2Configured(), false, "R2 should not be configured without env vars");
  assert.strictEqual(getStorageDriver(), "local", "Driver should default to local");
  console.log("   ✅ Default driver resolved to 'local'.");

  process.env.STORAGE_DRIVER = "r2";
  assert.strictEqual(isR2Configured(), true, "R2 should be configured when STORAGE_DRIVER=r2");
  assert.strictEqual(getStorageDriver(), "r2", "Driver should resolve to 'r2'");
  console.log("   ✅ Explicit STORAGE_DRIVER='r2' correctly recognized.");

  // Test 2: Local Video Upload Lifecycle
  console.log("\n👉 [2/6] Testing Local Storage Mode Upload...");
  delete process.env.STORAGE_DRIVER;

  const tempDir = path.join(os.tmpdir(), "yourtube_test_storage_" + Date.now());
  fs.mkdirSync(tempDir, { recursive: true });
  process.env.UPLOAD_DIR = tempDir;

  const testFile = path.join(tempDir, "test_upload_file.mp4");
  fs.writeFileSync(testFile, Buffer.from("test-video-content-for-storage-audit-12345"));

  const uploadResult = await uploadVideoFile({
    localFilePath: testFile,
    filename: "test_upload_file.mp4",
    mimetype: "video/mp4",
  });

  assert.strictEqual(uploadResult.storageType, "local");
  assert.strictEqual(uploadResult.filepath, "uploads/test_upload_file.mp4");
  assert.strictEqual(uploadResult.filename, "test_upload_file.mp4");
  assert(uploadResult.sizeBytes > 0);
  assert(fs.existsSync(testFile), "Local file should be retained in local mode");
  console.log("   ✅ Local upload verified: filepath stored, file retained on disk.");

  // Test 3: Local Range Streaming (HTTP 206 Partial Content)
  console.log("\n👉 [3/6] Testing Local Range Request Streaming (206 Partial Content)...");
  let responseStatusCode = 0;
  const responseHeaders = {};
  let responseEnded = false;

  const mockReq = {
    headers: {
      range: "bytes=0-10",
    },
  };

  const mockRes = {
    writeHead(status, headers) {
      responseStatusCode = status;
      Object.assign(responseHeaders, headers);
      return this;
    },
    status(s) {
      responseStatusCode = s;
      return this;
    },
    setHeader(k, v) {
      responseHeaders[k] = v;
      return this;
    },
    end() {
      responseEnded = true;
      return this;
    },
    pipe() {},
  };

  // Mock pipe for stream
  const originalPipe = fs.ReadStream.prototype.pipe;
  fs.ReadStream.prototype.pipe = function (dest) {
    return dest;
  };

  await streamVideo(mockReq, mockRes, {
    filepath: testFile,
    filename: "test_upload_file.mp4",
    filetype: "video/mp4",
  });

  assert.strictEqual(responseStatusCode, 206, "Should respond with HTTP 206 Partial Content");
  assert.strictEqual(responseHeaders["Accept-Ranges"], "bytes");
  assert(responseHeaders["Content-Range"].startsWith("bytes 0-10/"));
  assert.strictEqual(responseHeaders["Content-Length"], 11);
  console.log("   ✅ HTTP 206 Partial Content range requests verified.");

  // Test 4: Download Streaming (Content-Disposition: attachment)
  console.log("\n👉 [4/6] Testing Download Streaming Headers...");
  const downloadHeaders = {};
  const mockDownloadRes = {
    setHeader(k, v) {
      downloadHeaders[k] = v;
    },
    pipe() {},
  };

  await streamDownload(
    {},
    mockDownloadRes,
    {
      filepath: testFile,
      filename: "test_upload_file.mp4",
      filetype: "video/mp4",
    },
    "my_test_video.mp4"
  );

  assert.strictEqual(
    downloadHeaders["Content-Disposition"],
    'attachment; filename="my_test_video.mp4"'
  );
  assert.strictEqual(downloadHeaders["Content-Type"], "video/mp4");
  assert(downloadHeaders["Content-Length"] > 0);
  console.log("   ✅ Download attachment headers verified.");

  // Restore ReadStream.pipe
  fs.ReadStream.prototype.pipe = originalPipe;

  // Clean up temp dir after small delay to let file descriptors close
  setTimeout(() => {
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {}
  }, 100);

  // Test 5: WebRTC STUN Default Endpoint
  console.log("\n👉 [5/6] Testing WebRTC Default ICE Servers Endpoint...");
  delete process.env.TURN_SERVER;
  delete process.env.TURN_SECRET;
  delete process.env.TURN_USERNAME;
  delete process.env.TURN_CREDENTIAL;

  let iceStatus = 0;
  let iceData = null;

  const mockIceRes = {
    status(s) {
      iceStatus = s;
      return this;
    },
    json(d) {
      iceData = d;
      return this;
    },
  };

  await getIceServers({}, mockIceRes);

  assert.strictEqual(iceStatus, 200);
  assert(Array.isArray(iceData.iceServers));
  assert(iceData.iceServers.length >= 2);
  assert(iceData.iceServers[0].urls.includes("stun:"));
  console.log("   ✅ Default public STUN servers returned safely.");

  // Test 6: Ephemeral HMAC-SHA1 TURN Credentials
  console.log("\n👉 [6/6] Testing Ephemeral HMAC-SHA1 TURN Credential Generation...");
  process.env.TURN_SERVER = "turns:turn.yourtube.com:5349";
  process.env.TURN_SECRET = "super_secret_turn_signing_key_99";

  let ephemStatus = 0;
  let ephemData = null;
  const mockEphemRes = {
    status(s) {
      ephemStatus = s;
      return this;
    },
    json(d) {
      ephemData = d;
      return this;
    },
  };

  await getIceServers({ user: { _id: "user123" } }, mockEphemRes);

  assert.strictEqual(ephemStatus, 200);
  const turnEntry = ephemData.iceServers.find((s) => s.urls && s.urls.includes("turns:turn.yourtube.com:5349"));
  assert(turnEntry, "Should include configured TURN server");
  assert(turnEntry.username.includes(":user123"), "Username should contain expiry and user id");
  assert(turnEntry.credential, "Credential should be present");

  // Verify HMAC-SHA1 signature
  const expectedHmac = crypto.createHmac("sha1", process.env.TURN_SECRET).update(turnEntry.username).digest("base64");
  assert.strictEqual(turnEntry.credential, expectedHmac, "TURN credential should match HMAC-SHA1 hash of username");
  console.log("   ✅ Ephemeral TURN credentials verified: HMAC-SHA1 calculated, secrets never exposed to frontend.");

  // Restore env
  process.env = originalEnv;

  console.log("\n==================================================");
  console.log("  🎉 ALL 6 STORAGE & WEBRTC TESTS PASSED 100%!   ");
  console.log("==================================================");
};

runTests().catch((err) => {
  console.error("Test failed:", err);
  process.exit(1);
});
