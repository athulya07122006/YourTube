import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import request from "supertest";
import assert from "assert";
import fs from "fs";
import path from "path";
import os from "os";
import crypto from "crypto";
import jwt from "jsonwebtoken";

// Set environment to test mode and isolate uploads in os.tmpdir() - NEVER touch server/uploads/
const testUploadsDir = path.join(os.tmpdir(), "yourtube_download_test_" + Date.now());
if (!fs.existsSync(testUploadsDir)) {
  fs.mkdirSync(testUploadsDir, { recursive: true });
}
process.env.NODE_ENV = "test";
process.env.UPLOAD_DIR = testUploadsDir;
process.env.DOWNLOAD_TOKEN_SECRET = "test-download-token-secret-xyz";

import { app } from "../index.js";
import { connectDB, closeDB } from "../config/db.js";
import User from "../Modals/Auth.js";
import Video from "../Modals/video.js";
import Download from "../Modals/download.js";
import DownloadQuota from "../Modals/downloadQuota.js";
import { DOWNLOAD_LIMITS, getEffectivePlan } from "../config/plans.js";
import { TEST_DEVICE_ID, trustDeviceForUser, requestWithDevice } from "./fixtures/trustedDeviceFixture.js";

const trustedReq = (a) => requestWithDevice(a, TEST_DEVICE_ID);

async function runDownloadTests() {
  console.log("==================================================");
  console.log("  YOURTUBE CONTROLLED VIDEO DOWNLOAD TEST SUITE   ");
  console.log("==================================================\n");

  let mongod;
  let freeUser;
  let bronzeUser;
  let expiredUser;
  let testVideo;
  let testVideoPath;

  try {
    // 0. Setup In-Memory Mongo and DB connection
    console.log("👉 [1/8] Setting up In-Memory MongoDB & Test Fixtures...");
    mongod = await MongoMemoryServer.create();
    const uri = mongod.getUri();
    process.env.DB_URL = uri;
    await connectDB(uri);

    // Copy genuine valid MP4 fixture to test uploads directory
    const fixtureSource = path.resolve("test", "fixtures", "valid_test_video.mp4");
    testVideoPath = path.join(testUploadsDir, "test-video-file-123.mp4");
    fs.copyFileSync(fixtureSource, testVideoPath);

    // Create a creator user and a test video in MongoDB
    const creator = await User.create({
      email: "creator@example.com",
      name: "Creator Account",
      channelname: "Super Channel",
      plan: "free",
    });

    testVideo = await Video.create({
      videotitle: "Advanced TypeScript Architecture 2026",
      filename: "test-video-file-123.mp4",
      filetype: "video/mp4",
      filepath: `uploads/test-video-file-123.mp4`,
      filesize: "4.50MB",
      videochanel: "Super Channel",
      uploader: creator._id,
      downloadCount: 0,
    });

    console.log(`   ✅ Test video created with ID: ${testVideo._id}\n`);

    // -------------------------------------------------------------
    // TEST 1: UNAUTHENTICATED ENDPOINTS RETURN 401
    // -------------------------------------------------------------
    console.log("👉 [2/8] Testing Unauthenticated Rejection (401)...");
    const unauthStatus = await trustedReq(app).get("/download/status");
    assert.strictEqual(unauthStatus.status, 401, "GET /download/status without auth must return 401");

    const unauthDownload = await trustedReq(app).post(`/download/${testVideo._id}`);
    assert.strictEqual(unauthDownload.status, 401, "POST /download/:videoId without auth must return 401");

    const unauthMy = await trustedReq(app).get("/download/my");
    assert.strictEqual(unauthMy.status, 401, "GET /download/my without auth must return 401");
    console.log("   ✅ Unauthenticated requests properly rejected with 401.\n");

    // -------------------------------------------------------------
    // TEST 2: FREE USER 1ST DOWNLOAD SUCCEEDS, 2ND BLOCKED (429)
    // -------------------------------------------------------------
    console.log("👉 [3/8] Testing Free User Daily Quota (1 per day)...");
    freeUser = await User.create({
      email: "freeuser@example.com",
      name: "Free User",
      plan: "free",
      planExpiresAt: null,
    });
    await trustDeviceForUser(freeUser._id);

    // Check status before download
    const statusBefore = await trustedReq(app)
      .get("/download/status")
      .set("Authorization", `Bearer test-token-${freeUser.email}`);
    assert.strictEqual(statusBefore.status, 200);
    assert.strictEqual(statusBefore.body.plan, "free");
    assert.strictEqual(statusBefore.body.dailyLimit, 1);
    assert.strictEqual(statusBefore.body.usedToday, 0);
    assert.strictEqual(statusBefore.body.remainingToday, 1);
    assert(statusBefore.body.resetsAt, "Expected resetsAt timestamp");

    // 1st Download request -> Must succeed (200)
    const firstReq = await trustedReq(app)
      .post(`/download/${testVideo._id}`)
      .set("Authorization", `Bearer test-token-${freeUser.email}`);

    assert.strictEqual(firstReq.status, 200, `First download should return 200, got ${firstReq.status}`);
    assert.strictEqual(firstReq.body.success, true);
    assert(firstReq.body.token, "Download token must be returned");
    assert.strictEqual(firstReq.body.remainingToday, 0);
    assert.strictEqual(firstReq.body.dailyLimit, 1);
    assert.strictEqual(firstReq.body.usedToday, 1);

    // Verify database updates
    const videoAfterDownload = await Video.findById(testVideo._id);
    assert.strictEqual(videoAfterDownload.downloadCount, 1, "Video downloadCount should be 1");

    const downloadDoc = await Download.findOne({ user: freeUser._id });
    assert(downloadDoc, "Download record must be created in MongoDB");
    assert.strictEqual(downloadDoc.videoTitle, testVideo.videotitle);
    assert.strictEqual(downloadDoc.planAtDownload, "free");
    console.log("   ✅ Free user 1st download succeeded with token and database records.");

    // 2nd Download request on same UTC day -> Must fail with 429 (Daily limit reached)
    const secondReq = await trustedReq(app)
      .post(`/download/${testVideo._id}`)
      .set("Authorization", `Bearer test-token-${freeUser.email}`);

    assert.strictEqual(secondReq.status, 429, `Second download should return 429, got ${secondReq.status}`);
    assert.strictEqual(secondReq.body.upgradeRequired, true);
    assert.strictEqual(secondReq.body.dailyLimit, 1);
    assert.strictEqual(secondReq.body.usedToday, 1);
    assert.strictEqual(secondReq.body.remainingToday, 0);

    // Verify video downloadCount did not increment again
    const videoAfterFailed = await Video.findById(testVideo._id);
    assert.strictEqual(videoAfterFailed.downloadCount, 1, "Video downloadCount should remain 1");

    // Total download records for this user must remain 1
    const totalDownloadsFree = await Download.countDocuments({ user: freeUser._id });
    assert.strictEqual(totalDownloadsFree, 1, "Only 1 download record should exist for free user");
    console.log("   ✅ Free user 2nd download properly rejected with HTTP 429 and upgradeRequired.\n");

    // -------------------------------------------------------------
    // TEST 3: PREMIUM (BRONZE) USER GETS HIGHER QUOTA (5 per day)
    // -------------------------------------------------------------
    console.log("👉 [4/8] Testing Bronze Tier Quota (5 downloads per day)...");
    bronzeUser = await User.create({
      email: "bronzeuser@example.com",
      name: "Bronze User",
      plan: "bronze",
      planExpiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000), // active 30 days
    });
    await trustDeviceForUser(bronzeUser._id);

    const bronzeStatus = await trustedReq(app)
      .get("/download/status")
      .set("Authorization", `Bearer test-token-${bronzeUser.email}`);
    assert.strictEqual(bronzeStatus.body.plan, "bronze");
    assert.strictEqual(bronzeStatus.body.dailyLimit, 5);
    assert.strictEqual(bronzeStatus.body.remainingToday, 5);

    // Perform 5 successful downloads
    for (let i = 1; i <= 5; i++) {
      const res = await trustedReq(app)
        .post(`/download/${testVideo._id}`)
        .set("Authorization", `Bearer test-token-${bronzeUser.email}`);
      assert.strictEqual(res.status, 200, `Bronze download #${i} should succeed with 200`);
      assert.strictEqual(res.body.usedToday, i);
      assert.strictEqual(res.body.remainingToday, 5 - i);
    }
    console.log("   ✅ Bronze user completed 5 downloads successfully.");

    // 6th download must be blocked with 429
    const bronze6th = await trustedReq(app)
      .post(`/download/${testVideo._id}`)
      .set("Authorization", `Bearer test-token-${bronzeUser.email}`);
    assert.strictEqual(bronze6th.status, 429, "6th download for bronze user must return 429");
    assert.strictEqual(bronze6th.body.upgradeRequired, true);
    console.log("   ✅ Bronze user 6th download properly rejected with 429.\n");

    // -------------------------------------------------------------
    // TEST 4: EXPIRED PLAN FALLBACK TO FREE (1 download)
    // -------------------------------------------------------------
    console.log("👉 [5/8] Testing Expired Premium Plan Fallback to Free...");
    expiredUser = await User.create({
      email: "expireduser@example.com",
      name: "Expired Gold User",
      plan: "gold",
      planExpiresAt: new Date(Date.now() - 24 * 60 * 60 * 1000), // expired yesterday!
    });
    await trustDeviceForUser(expiredUser._id);

    const expiredStatus = await trustedReq(app)
      .get("/download/status")
      .set("Authorization", `Bearer test-token-${expiredUser.email}`);

    assert.strictEqual(expiredStatus.body.plan, "free", "Expired gold plan must evaluate to 'free'");
    assert.strictEqual(expiredStatus.body.dailyLimit, 1, "Daily limit must be free limit (1)");

    // 1st download succeeds
    const expired1st = await trustedReq(app)
      .post(`/download/${testVideo._id}`)
      .set("Authorization", `Bearer test-token-${expiredUser.email}`);
    assert.strictEqual(expired1st.status, 200);

    // 2nd download blocked
    const expired2nd = await trustedReq(app)
      .post(`/download/${testVideo._id}`)
      .set("Authorization", `Bearer test-token-${expiredUser.email}`);
    assert.strictEqual(expired2nd.status, 429);
    console.log("   ✅ Expired premium plan strictly enforced as free tier.\n");

    // -------------------------------------------------------------
    // TEST 5: CONCURRENCY RACE CONDITION PREVENTION
    // -------------------------------------------------------------
    console.log("👉 [6/8] Testing Concurrency Safety with Atomic Quota Updates...");
    const concurrentUser = await User.create({
      email: "concurrent@example.com",
      name: "Concurrent Test User",
      plan: "free",
      planExpiresAt: null,
    });
    await trustDeviceForUser(concurrentUser._id);

    // Fire 6 simultaneous download requests
    const promises = Array.from({ length: 6 }).map(() =>
      trustedReq(app)
        .post(`/download/${testVideo._id}`)
        .set("Authorization", `Bearer test-token-${concurrentUser.email}`)
    );

    const results = await Promise.all(promises);
    const successCount = results.filter((r) => r.status === 200).length;
    const rateLimitedCount = results.filter((r) => r.status === 429).length;

    assert.strictEqual(successCount, 1, `Exactly 1 concurrent request must succeed for free user, got ${successCount}`);
    assert.strictEqual(rateLimitedCount, 5, `Remaining 5 concurrent requests must be rejected with 429, got ${rateLimitedCount}`);

    // Verify quota document in DB has count = 1
    const quotaDoc = await DownloadQuota.findOne({ user: concurrentUser._id });
    assert.strictEqual(quotaDoc.count, 1, "Quota document count must equal exactly 1");
    console.log(`   ✅ Concurrency verified: exactly 1 succeeded, ${rateLimitedCount} rejected atomically.\n`);

    // -------------------------------------------------------------
    // TEST 6: DOWNLOAD TOKEN STREAMING & SHA256 BYTE VERIFICATION
    // -------------------------------------------------------------
    console.log("👉 [7/8] Testing Download Token File Streaming & SHA256 Integrity...");
    // 6a: Valid token streaming and sha256 byte-for-byte comparison
    const validToken = firstReq.body.token;
    const streamRes = await trustedReq(app).get(`/download/file/${validToken}`);
    assert.strictEqual(streamRes.status, 200);
    assert(
      streamRes.headers["content-disposition"].includes("attachment; filename="),
      "Headers must include Content-Disposition: attachment"
    );
    assert.strictEqual(streamRes.headers["content-type"], "video/mp4");
    
    // Calculate SHA256 of stored file vs streamed response
    const storedFileBuffer = fs.readFileSync(testVideoPath);
    const storedSha256 = crypto.createHash("sha256").update(storedFileBuffer).digest("hex");
    const downloadedBuffer = Buffer.isBuffer(streamRes.body)
      ? streamRes.body
      : Buffer.from(streamRes.text || "");
    const downloadedSha256 = crypto.createHash("sha256").update(downloadedBuffer).digest("hex");

    assert.strictEqual(
      downloadedSha256,
      storedSha256,
      "SHA256 of downloaded stream must match the stored file byte-for-byte"
    );
    console.log(`   ✅ SHA256 byte-for-byte verified: ${downloadedSha256}`);

    // 6b: Tampered token returns 400
    const tamperedRes = await trustedReq(app).get("/download/file/invalid-tampered-token-12345");
    assert.strictEqual(tamperedRes.status, 400, "Tampered token must return 400");

    // 6c: Expired token returns 410
    const expiredToken = jwt.sign(
      {
        userId: freeUser._id.toString(),
        videoId: testVideo._id.toString(),
        purpose: "video-download",
      },
      process.env.DOWNLOAD_TOKEN_SECRET,
      { expiresIn: "-10s" } // already expired
    );
    const expiredStreamRes = await trustedReq(app).get(`/download/file/${expiredToken}`);
    assert.strictEqual(expiredStreamRes.status, 410, "Expired token must return 410");

    // 6d: Missing video file returns 404
    const ghostVideo = await Video.create({
      videotitle: "Ghost Video",
      filename: "non_existent_file.mp4",
      filetype: "video/mp4",
      filepath: "uploads/non_existent_file.mp4",
      filesize: "1.00MB",
      videochanel: "Ghost Channel",
      uploader: creator._id,
    });
    const ghostToken = jwt.sign(
      {
        userId: freeUser._id.toString(),
        videoId: ghostVideo._id.toString(),
        purpose: "video-download",
      },
      process.env.DOWNLOAD_TOKEN_SECRET,
      { expiresIn: "60s" }
    );
    const ghostStreamRes = await trustedReq(app).get(`/download/file/${ghostToken}`);
    assert.strictEqual(ghostStreamRes.status, 404, "Missing file on disk must return 404");

    // 6e: Invalid/corrupt file (e.g. plain text) returns 422
    const corruptPath = path.join(testUploadsDir, "corrupt_video.mp4");
    fs.writeFileSync(corruptPath, "Corrupted video file content (not an MP4).");
    const corruptVideo = await Video.create({
      videotitle: "Corrupted Video",
      filename: "corrupt_video.mp4",
      filetype: "video/mp4",
      filepath: `uploads/corrupt_video.mp4`,
      filesize: "0.01MB",
      videochanel: "Test Channel",
      uploader: creator._id,
    });
    const corruptToken = jwt.sign(
      {
        userId: freeUser._id.toString(),
        videoId: corruptVideo._id.toString(),
        purpose: "video-download",
      },
      process.env.DOWNLOAD_TOKEN_SECRET,
      { expiresIn: "60s" }
    );
    const corruptStreamRes = await trustedReq(app).get(`/download/file/${corruptToken}`);
    assert.strictEqual(corruptStreamRes.status, 422, "Corrupted/invalid file signature must return 422");
    console.log("   ✅ Security verified: Expired (410), Missing (404), Corrupted (422), Tampered (400) properly handled.\n");

    // -------------------------------------------------------------
    // TEST 7: USER DOWNLOAD HISTORY (/download/my) & PLAN SWITCHING
    // -------------------------------------------------------------
    console.log("👉 [8/8] Testing Download History (/download/my) and Dev Plan Switching...");
    const myHistory = await trustedReq(app)
      .get("/download/my")
      .set("Authorization", `Bearer test-token-${freeUser.email}`);

    assert.strictEqual(myHistory.status, 200);
    assert.strictEqual(myHistory.body.total, 1);
    assert.strictEqual(myHistory.body.downloads.length, 1);
    assert.strictEqual(myHistory.body.downloads[0].videoTitle, testVideo.videotitle);
    assert.strictEqual(myHistory.body.quotaStatus.plan, "free");
    console.log("   ✅ /download/my accurately lists user's download records.");

    // Test dev plan update endpoint
    const planUpdateRes = await trustedReq(app)
      .patch("/download/plan")
      .set("Authorization", `Bearer test-token-${freeUser.email}`)
      .send({ plan: "gold" });

    assert.strictEqual(planUpdateRes.status, 200);
    assert.strictEqual(planUpdateRes.body.effectivePlan, "gold");
    assert.strictEqual(planUpdateRes.body.dailyLimit, 25);
    console.log("   ✅ Dev plan switching verified (user upgraded to Gold, limit: 25).\n");

    console.log("==================================================");
    console.log("  🎉 ALL 8 DOWNLOAD CONTROL TESTS PASSED 100%!   ");
    console.log("==================================================");
  } catch (err) {
    console.error("\n❌ TEST FAILED:", err);
    process.exitCode = 1;
  } finally {
    // Cleanup temporary test uploads directory in os.tmpdir()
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

runDownloadTests();
