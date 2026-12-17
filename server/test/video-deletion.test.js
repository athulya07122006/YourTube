import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import request from "supertest";
import assert from "assert";
import fs from "fs";
import path from "path";
import os from "os";
import http from "http";
import { io as ClientIO } from "socket.io-client";

process.env.NODE_ENV = "test";

import { app } from "../index.js";
import { connectDB, closeDB } from "../config/db.js";
import { initSocketServer } from "../services/socketService.js";
import User from "../Modals/Auth.js";
import Video from "../Modals/video.js";
import Comment from "../Modals/comment.js";
import CommentReaction from "../Modals/commentReaction.js";
import CommentReport from "../Modals/commentReport.js";
import ModerationLog from "../Modals/moderationLog.js";
import Like from "../Modals/like.js";
import WatchLater from "../Modals/watchlater.js";
import History from "../Modals/history.js";
import WatchTime from "../Modals/watchTime.js";
import WatchParty from "../Modals/WatchParty.js";
import Payment from "../Modals/payment.js";
import InvoiceCounter from "../Modals/invoiceCounter.js";
import Download from "../Modals/download.js";
import DownloadQuota from "../Modals/downloadQuota.js";
import ChannelSubscription from "../Modals/channelSubscription.js";
import {
  setR2ClientForTesting,
  resolveSafeLocalVideoPaths,
  deleteLocalVideoFile,
} from "../services/storageService.js";
import { TEST_DEVICE_ID, trustDeviceForUser, requestWithDevice } from "./fixtures/trustedDeviceFixture.js";

const trustedReq = (a) => requestWithDevice(a, TEST_DEVICE_ID);

async function runVideoDeletionTests() {
  console.log("==================================================================");
  console.log("   OWNER-ONLY VIDEO DELETION & DATA INTEGRITY TEST SUITE          ");
  console.log("==================================================================\n");

  let mongod;
  const tempUploadDir = path.join(os.tmpdir(), `yourtube_delete_test_${Date.now()}`);
  const outsideDir = path.join(os.tmpdir(), `yourtube_outside_secret_${Date.now()}`);

  try {
    fs.mkdirSync(tempUploadDir, { recursive: true });
    fs.mkdirSync(outsideDir, { recursive: true });
    process.env.UPLOAD_DIR = tempUploadDir;

    mongod = await MongoMemoryServer.create();
    const uri = mongod.getUri();
    await connectDB(uri);

    const ownerToken = "Bearer test-token-owner@example.com";
    const attackerToken = "Bearer test-token-attacker@example.com";

    const owner = await User.create({
      email: "owner@example.com",
      name: "Video Owner",
      channelname: "Owner Channel",
      plan: "gold",
    });

    const attacker = await User.create({
      email: "attacker@example.com",
      name: "Other User",
      channelname: "Other Channel",
    });

    await trustDeviceForUser(owner._id);
    await trustDeviceForUser(attacker._id);

    // ------------------------------------------------------------------
    // 1. Auth, ID validation, 404 & non-owner 403 checks
    // ------------------------------------------------------------------
    console.log("👉 [1/8] Testing auth, ID format, 404, and non-owner 403...");

    const localFileName = "owner-local-video.mp4";
    const localFilePath = path.join(tempUploadDir, localFileName);
    fs.writeFileSync(localFilePath, Buffer.from("fake-mp4-binary-payload"));

    const ownerLocalVideo = await Video.create({
      videotitle: "Owner Local Video",
      filename: localFileName,
      filepath: `uploads/${localFileName}`,
      storageType: "local",
      storageKey: `uploads/${localFileName}`,
      filetype: "video/mp4",
      filesize: "1.00MB",
      videochanel: "Owner Channel",
      uploader: owner._id,
    });

    const resNoAuth = await trustedReq(app).delete(`/video/${ownerLocalVideo._id}`);
    assert.strictEqual(resNoAuth.status, 401);

    const resBadId = await trustedReq(app)
      .delete("/video/not-a-valid-objectid")
      .set("Authorization", ownerToken);
    assert.strictEqual(resBadId.status, 400);

    const missingId = new mongoose.Types.ObjectId();
    const resMissing = await trustedReq(app)
      .delete(`/video/${missingId}`)
      .set("Authorization", ownerToken);
    assert.strictEqual(resMissing.status, 404);

    // Non-owner cannot delete even if spoofing uploader/userId in body
    const resNonOwner = await trustedReq(app)
      .delete(`/video/${ownerLocalVideo._id}`)
      .set("Authorization", attackerToken)
      .send({ uploader: owner._id.toString(), userId: owner._id.toString() });
    assert.strictEqual(resNonOwner.status, 403);
    assert(await Video.exists({ _id: ownerLocalVideo._id }), "Video must remain in DB after 403");
    assert(fs.existsSync(localFilePath), "Local file must remain on disk after 403");
    console.log("   ✅ 401/400/404/403 security boundaries enforced.");

    // ------------------------------------------------------------------
    // 2. Cascade cleanup & billing/quota/download/unrelated preservation
    // ------------------------------------------------------------------
    console.log("👉 [2/8] Testing local video deletion, cascade cleanup & billing/quota preservation...");

    const unrelatedVideo = await Video.create({
      videotitle: "Unrelated Safe Video",
      filename: "unrelated.mp4",
      filepath: "uploads/unrelated.mp4",
      storageType: "local",
      storageKey: "uploads/unrelated.mp4",
      filetype: "video/mp4",
      filesize: "2.00MB",
      videochanel: "Owner Channel",
      uploader: owner._id,
    });

    const targetComment = await Comment.create({
      userid: attacker._id,
      videoid: ownerLocalVideo._id,
      commentbody: "Comment on deleted video",
      usercommented: "Other User",
    });
    const safeComment = await Comment.create({
      userid: attacker._id,
      videoid: unrelatedVideo._id,
      commentbody: "Comment on unrelated video",
      usercommented: "Other User",
    });

    await CommentReaction.create({
      commentId: targetComment._id,
      userId: owner._id,
      reactionType: "like",
    });
    await CommentReport.create({
      commentId: targetComment._id,
      reporterId: attacker._id,
      videoId: ownerLocalVideo._id,
      videoTitle: ownerLocalVideo.videotitle,
      videoOwnerId: owner._id,
      commentAuthorId: attacker._id,
      commentText: targetComment.commentbody,
      reason: "spam_misleading",
    });
    await ModerationLog.create({
      commentId: targetComment._id,
      moderatorId: owner._id,
      action: "dismiss_report",
      reason: "Checked",
    });
    await Like.create({ viewer: attacker._id, videoid: ownerLocalVideo._id });
    await WatchLater.create({ viewer: attacker._id, videoid: ownerLocalVideo._id });
    await History.create({ viewer: attacker._id, videoid: ownerLocalVideo._id });
    await WatchTime.create({
      user: attacker._id,
      video: ownerLocalVideo._id,
      watchedSeconds: 45,
      planAtWatch: "free",
    });
    const activeParty = await WatchParty.create({
      partyId: "party-del-001",
      inviteCode: "DEL001",
      title: "Party Watching Soon-Deleted Video",
      host: owner._id,
      video: ownerLocalVideo._id,
      status: "active",
    });

    // Preserved billing, subscription, quota & download history records
    const payment = await Payment.create({
      user: owner._id,
      plan: "gold",
      amount: 10000,
      status: "paid",
      razorpayOrderId: "order_del_test_1",
      invoiceNumber: "INV-20261208-0001",
    });
    const invoiceCounter = await InvoiceCounter.create({ date: "20261208", seq: 1 });
    const quota = await DownloadQuota.create({
      user: attacker._id,
      date: "2026-12-08",
      count: 1,
    });
    const downloadHistory = await Download.create({
      user: attacker._id,
      video: ownerLocalVideo._id,
      videoTitle: ownerLocalVideo.videotitle,
      videoChannel: ownerLocalVideo.videochanel,
      planAtDownload: "free",
      downloadDate: "2026-12-08",
    });
    const sub = await ChannelSubscription.create({
      subscriberId: attacker._id,
      channelId: owner._id,
    });

    const resDeleteLocal = await trustedReq(app)
      .delete(`/video/${ownerLocalVideo._id}`)
      .set("Authorization", ownerToken);

    assert.strictEqual(resDeleteLocal.status, 200);
    assert.strictEqual(resDeleteLocal.body.success, true);
    assert.strictEqual(fs.existsSync(localFilePath), false, "Local video file must be unlinked");
    assert.strictEqual(await Video.exists({ _id: ownerLocalVideo._id }), null);

    // Verify cascade cleanup
    assert.strictEqual(await Comment.countDocuments({ videoid: ownerLocalVideo._id }), 0);
    assert.strictEqual(await CommentReaction.countDocuments({ commentId: targetComment._id }), 0);
    assert.strictEqual(await CommentReport.countDocuments({ videoId: ownerLocalVideo._id }), 0);
    assert.strictEqual(await ModerationLog.countDocuments({ commentId: targetComment._id }), 0);
    assert.strictEqual(await Like.countDocuments({ videoid: ownerLocalVideo._id }), 0);
    assert.strictEqual(await WatchLater.countDocuments({ videoid: ownerLocalVideo._id }), 0);
    assert.strictEqual(await History.countDocuments({ videoid: ownerLocalVideo._id }), 0);
    assert.strictEqual(await WatchTime.countDocuments({ video: ownerLocalVideo._id }), 0);

    // Verify active WatchParty safely ended
    const updatedParty = await WatchParty.findById(activeParty._id);
    assert.strictEqual(updatedParty.status, "ended");

    // Verify preserved records & unrelated video
    assert(await Video.exists({ _id: unrelatedVideo._id }), "Unrelated video must remain");
    assert(await Comment.exists({ _id: safeComment._id }), "Unrelated comment must remain");
    assert(await Payment.exists({ _id: payment._id }), "Payment must be preserved");
    assert(await InvoiceCounter.exists({ _id: invoiceCounter._id }), "InvoiceCounter must be preserved");
    const preservedQuota = await DownloadQuota.findById(quota._id);
    assert.strictEqual(preservedQuota.count, 1, "Download quota must not be reset");
    assert(await Download.exists({ _id: downloadHistory._id }), "Download history must be preserved");
    assert(await ChannelSubscription.exists({ _id: sub._id }), "Subscription must be preserved");
    console.log("   ✅ Local deletion, cascade cleanup & billing/quota preservation verified.");

    // ------------------------------------------------------------------
    // 3. Path traversal protection
    // ------------------------------------------------------------------
    console.log("👉 [3/8] Testing local path traversal protection...");
    const outsideSecretFile = path.join(outsideDir, "outside-important.txt");
    fs.writeFileSync(outsideSecretFile, "must never be deleted");

    const traversalResolution = resolveSafeLocalVideoPaths({
      filepath: "../../outside-important.txt",
      storageKey: `../${path.basename(outsideDir)}/outside-important.txt`,
      filename: "../outside-important.txt",
    });
    assert.strictEqual(traversalResolution.safePaths.length, 0);
    assert.strictEqual(traversalResolution.traversalBlocked, true);

    await deleteLocalVideoFile({
      _id: "traversal-test",
      filepath: outsideSecretFile,
      storageKey: "../../outside-important.txt",
      filename: "../outside-important.txt",
    });
    assert(fs.existsSync(outsideSecretFile), "External file outside uploads must never be deleted");
    console.log("   ✅ Path traversal blocked; external file intact.");

    // ------------------------------------------------------------------
    // 4. Owner deleting R2 video & handling NoSuchKey idempotently
    // ------------------------------------------------------------------
    console.log("👉 [4/8] Testing R2 deletion & NoSuchKey tolerance...");
    process.env.STORAGE_DRIVER = "r2";
    process.env.R2_BUCKET_NAME = "test-bucket";
    process.env.R2_ACCOUNT_ID = "test-acct";
    process.env.R2_ACCESS_KEY_ID = "test-key";
    process.env.R2_SECRET_ACCESS_KEY = "test-secret";

    const r2DeletedKeys = [];
    setR2ClientForTesting({
      send: async (cmd) => {
        r2DeletedKeys.push({ bucket: cmd.input.Bucket, key: cmd.input.Key });
        return {};
      },
    });

    const r2Video = await Video.create({
      videotitle: "Owner R2 Video",
      filename: "owner-r2.mp4",
      filepath: "r2://videos/owner-r2.mp4",
      storageType: "r2",
      storageKey: "videos/owner-r2.mp4",
      filetype: "video/mp4",
      filesize: "5.00MB",
      videochanel: "Owner Channel",
      uploader: owner._id,
    });

    const resDeleteR2 = await trustedReq(app)
      .delete(`/video/${r2Video._id}`)
      .set("Authorization", ownerToken);

    assert.strictEqual(resDeleteR2.status, 200);
    assert.strictEqual(r2DeletedKeys.length, 1);
    assert.strictEqual(r2DeletedKeys[0].bucket, "test-bucket");
    assert.strictEqual(r2DeletedKeys[0].key, "videos/owner-r2.mp4");
    assert.strictEqual(await Video.exists({ _id: r2Video._id }), null);

    // NoSuchKey on already-deleted object still deletes DB record cleanly
    setR2ClientForTesting({
      send: async () => {
        const err = new Error("The specified key does not exist.");
        err.name = "NoSuchKey";
        throw err;
      },
    });

    const r2MissingObjVideo = await Video.create({
      videotitle: "Already Missing R2 Video",
      filename: "missing-r2.mp4",
      filepath: "r2://videos/missing-r2.mp4",
      storageType: "r2",
      storageKey: "videos/missing-r2.mp4",
      filetype: "video/mp4",
      filesize: "1.00MB",
      videochanel: "Owner Channel",
      uploader: owner._id,
    });

    const resMissingR2 = await trustedReq(app)
      .delete(`/video/${r2MissingObjVideo._id}`)
      .set("Authorization", ownerToken);
    assert.strictEqual(resMissingR2.status, 200);
    assert.strictEqual(resMissingR2.body.storageCleanup.alreadyMissingInStorage, true);
    assert.strictEqual(await Video.exists({ _id: r2MissingObjVideo._id }), null);
    console.log("   ✅ R2 deletion & NoSuchKey idempotent cleanup verified.");

    // ------------------------------------------------------------------
    // 5. Shared storage object protection
    // ------------------------------------------------------------------
    console.log("👉 [5/8] Testing shared storage object protection...");
    let sharedR2Deletes = 0;
    setR2ClientForTesting({
      send: async () => {
        sharedR2Deletes += 1;
        return {};
      },
    });

    const sharedA = await Video.create({
      videotitle: "Shared Ref A",
      filename: "shared.mp4",
      filepath: "r2://videos/shared.mp4",
      storageType: "r2",
      storageKey: "videos/shared.mp4",
      filetype: "video/mp4",
      filesize: "3.00MB",
      videochanel: "Owner Channel",
      uploader: owner._id,
    });
    const sharedB = await Video.create({
      videotitle: "Shared Ref B",
      filename: "shared.mp4",
      filepath: "r2://videos/shared.mp4",
      storageType: "r2",
      storageKey: "videos/shared.mp4",
      filetype: "video/mp4",
      filesize: "3.00MB",
      videochanel: "Owner Channel",
      uploader: owner._id,
    });

    const resSharedDelete = await trustedReq(app)
      .delete(`/video/${sharedA._id}`)
      .set("Authorization", ownerToken);

    assert.strictEqual(resSharedDelete.status, 200);
    assert.strictEqual(sharedR2Deletes, 0, "Shared R2 object must NOT be deleted while another doc references it");
    assert.strictEqual(resSharedDelete.body.storageCleanup.sharedReferencePreserved, true);
    assert(await Video.exists({ _id: sharedB._id }), "Second referencing record must remain intact");
    console.log("   ✅ Shared storage object protected.");

    // ------------------------------------------------------------------
    // 6. R2 failure recovery (storage 500 preserves DB state safely)
    // ------------------------------------------------------------------
    console.log("👉 [6/8] Testing R2 failure recovery preserves DB intact...");
    setR2ClientForTesting({
      send: async () => {
        throw new Error("R2 upstream 503 Service Unavailable");
      },
    });

    const failR2Video = await Video.create({
      videotitle: "Fail R2 Recovery Video",
      filename: "fail-r2.mp4",
      filepath: "r2://videos/fail-r2.mp4",
      storageType: "r2",
      storageKey: "videos/fail-r2.mp4",
      filetype: "video/mp4",
      filesize: "2.00MB",
      videochanel: "Owner Channel",
      uploader: owner._id,
    });

    const resR2Fail = await trustedReq(app)
      .delete(`/video/${failR2Video._id}`)
      .set("Authorization", ownerToken);

    assert.strictEqual(resR2Fail.status, 502);
    assert.strictEqual(resR2Fail.body.code, "STORAGE_DELETE_FAILED");
    assert(await Video.exists({ _id: failR2Video._id }), "Video record must be preserved on storage failure for safe retry");
    console.log("   ✅ Storage 5xx failure aborted cleanly with DB preserved.");

    // ------------------------------------------------------------------
    // 7. Concurrent deletion & double deletion guard
    // ------------------------------------------------------------------
    console.log("👉 [7/8] Testing concurrent & double deletion race protection...");
    setR2ClientForTesting({
      send: async () => {
        await new Promise((r) => setTimeout(r, 80));
        return {};
      },
    });

    const raceVideo = await Video.create({
      videotitle: "Race Condition Video",
      filename: "race.mp4",
      filepath: "r2://videos/race.mp4",
      storageType: "r2",
      storageKey: "videos/race.mp4",
      filetype: "video/mp4",
      filesize: "2.00MB",
      videochanel: "Owner Channel",
      uploader: owner._id,
    });

    const [raceRes1, raceRes2] = await Promise.all([
      trustedReq(app).delete(`/video/${raceVideo._id}`).set("Authorization", ownerToken),
      trustedReq(app).delete(`/video/${raceVideo._id}`).set("Authorization", ownerToken),
    ]);

    const statuses = [raceRes1.status, raceRes2.status].sort((a, b) => a - b);
    assert.strictEqual(statuses[0], 200, `Expected one 200 response, got ${statuses}`);
    assert(statuses[1] === 409 || statuses[1] === 404, `Expected second concurrent delete to get 409 or 404, got ${statuses[1]}`);

    // Subsequent double delete returns 404
    const resDouble = await trustedReq(app)
      .delete(`/video/${raceVideo._id}`)
      .set("Authorization", ownerToken);
    assert.strictEqual(resDouble.status, 404);
    console.log("   ✅ Concurrent & repeated deletion handled cleanly.");

    // ------------------------------------------------------------------
    // 8. Missing file on local disk treated as already deleted
    // ------------------------------------------------------------------
    console.log("👉 [8/8] Testing missing local file idempotency...");
    delete process.env.STORAGE_DRIVER;
    setR2ClientForTesting(null);

    const missingLocalVideo = await Video.create({
      videotitle: "Missing Disk File Video",
      filename: "already-gone.mp4",
      filepath: "uploads/already-gone.mp4",
      storageType: "local",
      storageKey: "uploads/already-gone.mp4",
      filetype: "video/mp4",
      filesize: "1.00MB",
      videochanel: "Owner Channel",
      uploader: owner._id,
    });

    const resMissingLocal = await trustedReq(app)
      .delete(`/video/${missingLocalVideo._id}`)
      .set("Authorization", ownerToken);
    assert.strictEqual(resMissingLocal.status, 200);
    assert.strictEqual(resMissingLocal.body.storageCleanup.alreadyMissingInStorage, true);
    assert.strictEqual(await Video.exists({ _id: missingLocalVideo._id }), null);
    console.log("   ✅ Missing local file handled idempotently.");

    // ------------------------------------------------------------------
    // 9. Recoverable two-phase delete: R2 succeeds -> DB fails -> endpoints exclude tombstone -> safe retry
    // ------------------------------------------------------------------
    console.log("👉 [9/11] Testing R2 success + MongoDB failure -> tombstone exclusion -> safe retry...");
    process.env.STORAGE_DRIVER = "r2";
    process.env.R2_BUCKET_NAME = "test-bucket";
    process.env.R2_ACCOUNT_ID = "test-acct";
    process.env.R2_ACCESS_KEY_ID = "test-key";
    process.env.R2_SECRET_ACCESS_KEY = "test-secret";

    let deletedOnAttempt = 0;
    setR2ClientForTesting({
      send: async () => {
        deletedOnAttempt += 1;
        if (deletedOnAttempt === 1) {
          return {}; // R2 deletion succeeds on attempt 1
        }
        const err = new Error("NoSuchKey");
        err.name = "NoSuchKey";
        throw err; // Retry sees already deleted
      },
    });

    const partialVideo = await Video.create({
      videotitle: "Interrupted TwoPhase Video",
      filename: "twophase.mp4",
      filepath: "r2://videos/twophase.mp4",
      storageType: "r2",
      storageKey: "videos/twophase.mp4",
      filetype: "video/mp4",
      filesize: "4.00MB",
      videochanel: "Owner Channel",
      uploader: owner._id,
    });
    await Comment.create({
      userid: attacker._id,
      videoid: partialVideo._id,
      commentbody: "Comment before crash",
      usercommented: "Other User",
    });

    // Simulate MongoDB failure inside Phase 2 AFTER R2 succeeded
    const origCommentDeleteMany = Comment.deleteMany.bind(Comment);
    Comment.deleteMany = async () => {
      throw new Error("Simulated MongoDB WriteConflict during Phase 2");
    };

    let resInterrupted;
    try {
      resInterrupted = await trustedReq(app)
        .delete(`/video/${partialVideo._id}`)
        .set("Authorization", ownerToken);
    } finally {
      Comment.deleteMany = origCommentDeleteMany;
    }

    assert.strictEqual(resInterrupted.status, 500);
    assert.strictEqual(resInterrupted.body.code, "DB_DELETE_FAILED");
    assert.strictEqual(resInterrupted.body.retryable, true);

    const tombstoned = await Video.findById(partialVideo._id);
    assert(tombstoned, "Video doc must stay preserved for retry");
    assert.strictEqual(tombstoned.status, "deleting", "Video must be marked status='deleting'");

    // All public / watch / stream / download / ads endpoints MUST exclude deleting videos
    const listRes = await trustedReq(app).get("/video/getall");
    assert(!listRes.body.some((v) => v._id === partialVideo._id.toString()), "Deleting video excluded from getall");
    const searchRes = await trustedReq(app).get("/video/search?q=Interrupted");
    assert(!searchRes.body.some((v) => v._id === partialVideo._id.toString()), "Deleting video excluded from search");
    const channelRes = await trustedReq(app).get(`/video/channel/${owner._id}`);
    assert(!channelRes.body.some((v) => v._id === partialVideo._id.toString()), "Deleting video excluded from channel list");
    const getRes = await trustedReq(app).get(`/video/get/${partialVideo._id}`);
    assert.strictEqual(getRes.status, 404);
    const streamRes = await trustedReq(app).get(`/video/stream/${partialVideo._id}`);
    assert.strictEqual(streamRes.status, 404);
    const streamKeyRes = await trustedReq(app).get(`/video/stream-key/${encodeURIComponent("videos/twophase.mp4")}`);
    assert.strictEqual(streamKeyRes.status, 404);
    const dlRes = await trustedReq(app).post(`/download/${partialVideo._id}`).set("Authorization", ownerToken);
    assert.strictEqual(dlRes.status, 404);
    const adRes = await trustedReq(app).get(`/video/${partialVideo._id}/ad-decision`);
    assert.strictEqual(adRes.status, 404);

    // Retry interrupted deletion -> succeeds cleanly
    const resRetry = await trustedReq(app)
      .delete(`/video/${partialVideo._id}`)
      .set("Authorization", ownerToken);
    assert.strictEqual(resRetry.status, 200);
    assert.strictEqual(resRetry.body.storageCleanup.alreadyMissingInStorage, true);
    assert.strictEqual(await Video.exists({ _id: partialVideo._id }), null);
    assert.strictEqual(await Comment.countDocuments({ videoid: partialVideo._id }), 0);
    console.log("   ✅ Tombstone excluded from all endpoints & interrupted deletion retried cleanly.");

    // ------------------------------------------------------------------
    // 10. Normalized R2 & Local shared-storage protection
    // ------------------------------------------------------------------
    console.log("👉 [10/11] Testing normalized R2 & local shared-storage protection...");
    let normR2DeleteCount = 0;
    setR2ClientForTesting({
      send: async () => {
        normR2DeleteCount += 1;
        return {};
      },
    });

    // R2: Doc1 has r2://videos/norm.mp4 without storageKey; Doc2 has storageKey="videos/norm.mp4" & filepath="videos/norm.mp4"
    const r2Norm1 = await Video.create({
      videotitle: "R2 Norm 1",
      filename: "norm.mp4",
      filepath: "r2://videos/norm.mp4",
      storageType: "r2",
      filetype: "video/mp4",
      filesize: "1.00MB",
      videochanel: "Owner Channel",
      uploader: owner._id,
    });
    const r2Norm2 = await Video.create({
      videotitle: "R2 Norm 2",
      filename: "norm.mp4",
      filepath: "videos/norm.mp4",
      storageKey: "videos/norm.mp4",
      storageType: "r2",
      filetype: "video/mp4",
      filesize: "1.00MB",
      videochanel: "Owner Channel",
      uploader: owner._id,
    });

    const resR2Norm = await trustedReq(app)
      .delete(`/video/${r2Norm1._id}`)
      .set("Authorization", ownerToken);
    assert.strictEqual(resR2Norm.status, 200);
    assert.strictEqual(resR2Norm.body.storageCleanup.sharedReferencePreserved, true);
    assert.strictEqual(normR2DeleteCount, 0, "Normalized R2 shared key must not be deleted");
    assert(await Video.exists({ _id: r2Norm2._id }));

    // Local: backslash vs forward slash / filename normalization
    delete process.env.STORAGE_DRIVER;
    setR2ClientForTesting(null);
    const sharedLocalName = "shared-norm-local.mp4";
    const sharedLocalPath = path.join(tempUploadDir, sharedLocalName);
    fs.writeFileSync(sharedLocalPath, "shared-local-payload");

    const locNorm1 = await Video.create({
      videotitle: "Local Norm 1",
      filename: sharedLocalName,
      filepath: `uploads/${sharedLocalName}`,
      storageType: "local",
      filetype: "video/mp4",
      filesize: "1.00MB",
      videochanel: "Owner Channel",
      uploader: owner._id,
    });
    const locNorm2 = await Video.create({
      videotitle: "Local Norm 2",
      filename: sharedLocalName,
      filepath: `uploads\\${sharedLocalName}`,
      storageType: "local",
      filetype: "video/mp4",
      filesize: "1.00MB",
      videochanel: "Owner Channel",
      uploader: owner._id,
    });

    const resLocNorm = await trustedReq(app)
      .delete(`/video/${locNorm1._id}`)
      .set("Authorization", ownerToken);
    assert.strictEqual(resLocNorm.status, 200);
    assert.strictEqual(resLocNorm.body.storageCleanup.sharedReferencePreserved, true);
    assert(fs.existsSync(sharedLocalPath), "Normalized local shared file must remain on disk");
    assert(await Video.exists({ _id: locNorm2._id }));
    console.log("   ✅ R2 & Local shared-storage normalization protected files cleanly.");

    // ------------------------------------------------------------------
    // 11. Watch Party Socket.IO party:ended broadcast on video deletion
    // ------------------------------------------------------------------
    console.log("👉 [11/11] Testing Watch Party Socket.IO party:ended broadcast on video deletion...");
    const httpServer = http.createServer(app);
    initSocketServer(httpServer);
    await new Promise((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
    const port = httpServer.address().port;

    const partyVideo = await Video.create({
      videotitle: "WatchParty Deleted Live Video",
      filename: "wp-live-del.mp4",
      filepath: "uploads/wp-live-del.mp4",
      storageType: "local",
      filetype: "video/mp4",
      filesize: "1.00MB",
      videochanel: "Owner Channel",
      uploader: owner._id,
    });

    const liveParty = await WatchParty.create({
      partyId: "party-socket-del-1",
      inviteCode: "WPEND1",
      title: "Live Party During Video Delete",
      host: owner._id,
      video: partyVideo._id,
      status: "active",
    });

    const clientSocket = ClientIO(`http://127.0.0.1:${port}`, {
      auth: { token: "test-token-attacker@example.com", deviceId: TEST_DEVICE_ID },
      transports: ["websocket"],
    });

    try {
      await new Promise((resolve, reject) => {
        clientSocket.on("connect", () => {
          clientSocket.emit("party:join", { partyId: liveParty.partyId }, (ack) => {
            if (ack?.error) reject(new Error(ack.error));
            else resolve();
          });
        });
        clientSocket.on("connect_error", reject);
      });

      const endedEventPromise = new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error("Timed out waiting for party:ended socket event")), 4000);
        clientSocket.once("party:ended", (payload) => {
          clearTimeout(t);
          resolve(payload);
        });
      });

      const resWpDelete = await trustedReq(app)
        .delete(`/video/${partyVideo._id}`)
        .set("Authorization", ownerToken);
      assert.strictEqual(resWpDelete.status, 200);

      const endedPayload = await endedEventPromise;
      assert(endedPayload?.message?.toLowerCase().includes("ended"), "Socket room must receive party:ended payload");

      const endedDbParty = await WatchParty.findById(liveParty._id);
      assert.strictEqual(endedDbParty.status, "ended");
    } finally {
      clientSocket.disconnect();
      await new Promise((r) => setTimeout(r, 150));
      await new Promise((resolve) => httpServer.close(resolve));
    }
    console.log("   ✅ Watch Party Socket.IO party:ended broadcast verified cleanly.");

    console.log("\n==================================================================");
    console.log("   🎉 ALL VIDEO DELETION SECURITY & INTEGRITY TESTS PASSED!      ");
    console.log("==================================================================\n");
  } catch (err) {
    console.error("\n❌ VIDEO DELETION TEST SUITE FAILED:", err);
    process.exitCode = 1;
  } finally {
    setR2ClientForTesting(null);
    delete process.env.STORAGE_DRIVER;
    delete process.env.R2_BUCKET_NAME;
    delete process.env.R2_ACCOUNT_ID;
    delete process.env.R2_ACCESS_KEY_ID;
    delete process.env.R2_SECRET_ACCESS_KEY;
    delete process.env.UPLOAD_DIR;
    await closeDB();
    if (mongod) {
      await mongod.stop();
    }
    fs.rmSync(tempUploadDir, { recursive: true, force: true });
    fs.rmSync(outsideDir, { recursive: true, force: true });
    process.exit(process.exitCode || 0);
  }
}

runVideoDeletionTests();
