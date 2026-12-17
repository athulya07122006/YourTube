import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import request from "supertest";
import assert from "assert";
import fs from "fs";
import path from "path";
import os from "os";

// Isolate test uploads to a temporary directory in os.tmpdir() - NEVER touch real server/uploads/
const testUploadsDir = path.join(os.tmpdir(), "yourtube_test_uploads_" + Date.now());
if (!fs.existsSync(testUploadsDir)) {
  fs.mkdirSync(testUploadsDir, { recursive: true });
}
process.env.NODE_ENV = "test";
process.env.UPLOAD_DIR = testUploadsDir;

// Import server app and DB connector
import { app } from "../index.js";
import { connectDB, closeDB } from "../config/db.js";
import User from "../Modals/Auth.js";
import Video from "../Modals/video.js";
import Comment from "../Modals/comment.js";
import Like from "../Modals/like.js";
import WatchLater from "../Modals/watchlater.js";
import History from "../Modals/history.js";
import {
  TEST_DEVICE_ID,
  trustDeviceForUser,
  requestWithDevice,
} from "./fixtures/trustedDeviceFixture.js";

async function runTestSuite() {
  console.log("==================================================");
  console.log("   YOURTUBE BACKEND & DATABASE INTEGRATION TESTS   ");
  console.log("==================================================\n");

  let mongod;
  let testUser;
  let secondUser;
  let uploadedVideo;
  let testComment;

  try {
    // -------------------------------------------------------------
    // TEST 1: DATABASE CONNECTION & CONFIGURATION
    // -------------------------------------------------------------
    console.log("👉 [1/10] Testing MongoDB Connection Module...");
    mongod = await MongoMemoryServer.create();
    const uri = mongod.getUri();
    process.env.DB_URL = uri;

    const connection = await connectDB(uri);
    assert.strictEqual(mongoose.connection.readyState, 1, "Mongoose readyState should be 1 (connected)");
    console.log("   ✅ Database connected successfully via modular connectDB().\n");

    // -------------------------------------------------------------
    // TEST 2: USER REGISTRATION / GOOGLE AUTH PERSISTENCE
    // -------------------------------------------------------------
    console.log("👉 [2/10] Testing Google Sign-in / User Persistence...");
    const loginRes = await request(app)
      .post("/user/login")
      .set("Authorization", "Bearer test-token-alice@example.com")
      .send({ email: "alice@example.com", name: "Alice Creator" });

    assert([200, 201].includes(loginRes.status), `Expected 200 or 201, got ${loginRes.status}`);
    assert(loginRes.body.result, "Expected result user object");
    testUser = loginRes.body.result;
    assert.strictEqual(testUser.email, "alice@example.com");
    console.log(`   ✅ User persisted in MongoDB with ID: ${testUser._id}`);

    // Create a second user for ownership and interaction tests
    const secondUserRes = await request(app)
      .post("/user/login")
      .set("Authorization", "Bearer test-token-bob@example.com")
      .send({ email: "bob@example.com", name: "Bob Viewer" });
    assert([200, 201].includes(secondUserRes.status));
    secondUser = secondUserRes.body.result;
    assert.strictEqual(secondUser.email, "bob@example.com");
    await trustDeviceForUser(testUser._id);
    await trustDeviceForUser(secondUser._id);
    console.log(`   ✅ Second user created with ID: ${secondUser._id}\n`);

    // -------------------------------------------------------------
    // TEST 3: USER PROFILE UPDATE & OWNERSHIP ENFORCEMENT
    // -------------------------------------------------------------
    console.log("👉 [3/10] Testing User Profile Updates & Ownership...");
    // 3a: Authorized update
    const authedRequest = requestWithDevice(app, TEST_DEVICE_ID);
    const updateRes = await authedRequest
      .patch(`/user/update/${testUser._id}`)
      .set("Authorization", "Bearer test-token-alice@example.com")
      .send({ channelname: "Alice Tech Channel", description: "Tech tutorials and reviews" });

    assert.strictEqual(updateRes.status, 200);
    assert.strictEqual(updateRes.body.channelname, "Alice Tech Channel");
    assert.strictEqual(updateRes.body.description, "Tech tutorials and reviews");
    console.log("   ✅ Channel profile updated successfully.");

    // 3b: Unauthorized update (Bob trying to update Alice's channel)
    const forbiddenUpdateRes = await authedRequest
      .patch(`/user/update/${testUser._id}`)
      .set("Authorization", "Bearer test-token-bob@example.com")
      .send({ channelname: "Hacked Channel" });

    assert.strictEqual(forbiddenUpdateRes.status, 403, "Should reject unauthorized user profile update with 403 Forbidden");
    console.log("   ✅ Ownership security verified: cross-user profile update rejected with 403.\n");

    // -------------------------------------------------------------
    // TEST 4: VIDEO UPLOAD (VALID MP4 FIXTURE & SIGNATURE HARDENING)
    // -------------------------------------------------------------
    console.log("👉 [4/10] Testing Video Upload (Valid MP4 Fixture & Hardened Signature Check)...");
    
    // 4a. Verify that a fake text file renamed as .mp4 is REJECTED with 400
    const fakeTextPath = path.join(testUploadsDir, "fake_text_renamed.mp4");
    fs.writeFileSync(fakeTextPath, "This is plain text claiming to be a video.");
    const rejectedRes = await authedRequest
      .post("/video/upload")
      .set("Authorization", "Bearer test-token-alice@example.com")
      .field("videotitle", "Malicious / Corrupt Video Upload")
      .field("videochanel", "Alice Tech Channel")
      .field("uploader", testUser._id)
      .attach("file", fakeTextPath);

    assert.strictEqual(rejectedRes.status, 400, "Text file pretending to be MP4 must be rejected with 400");
    assert(rejectedRes.body.message.includes("Invalid video file signature"), "Expected signature failure message");
    console.log("   ✅ Upload hardening verified: plain text file rejected with 400.");
    if (fs.existsSync(fakeTextPath)) {
      fs.unlinkSync(fakeTextPath);
    }

    // 4b. Upload genuine valid MP4 fixture from test/fixtures/
    const fixturePath = path.resolve("test", "fixtures", "valid_test_video.mp4");
    assert(fs.existsSync(fixturePath), "Test fixture valid_test_video.mp4 must exist");

    const uploadRes = await authedRequest
      .post("/video/upload")
      .set("Authorization", "Bearer test-token-alice@example.com")
      .field("videotitle", "Learn Next.js & MongoDB in 2026")
      .field("videochanel", "Alice Tech Channel")
      .field("uploader", testUser._id)
      .attach("file", fixturePath);

    assert.strictEqual(uploadRes.status, 201, `Upload failed with status ${uploadRes.status}`);
    assert(uploadRes.body.video, "Uploaded video document missing from response");
    uploadedVideo = uploadRes.body.video;

    // Verify stored metadata
    assert.strictEqual(uploadedVideo.videotitle, "Learn Next.js & MongoDB in 2026");
    assert.strictEqual(uploadedVideo.views, 0);
    assert.strictEqual(uploadedVideo.Like, 0);
    assert(!uploadedVideo.filepath.includes("\\"), "Filepath should have normalized forward slashes");
    console.log(`   ✅ Valid video uploaded successfully. ID: ${uploadedVideo._id}, Path: ${uploadedVideo.filepath}`);
    console.log("   ✅ File stored in isolated temporary directory (server/uploads/ untouched).\n");

    // -------------------------------------------------------------
    // TEST 5: VIDEO RETRIEVAL & SEARCH
    // -------------------------------------------------------------
    console.log("👉 [5/10] Testing Video Retrieval, Search & Channel Filtering...");
    // 5a: Get all videos
    const getAllRes = await request(app).get("/video/getall");
    assert.strictEqual(getAllRes.status, 200);
    assert(Array.isArray(getAllRes.body) && getAllRes.body.length >= 1);
    console.log(`   ✅ /video/getall returned ${getAllRes.body.length} video(s).`);

    // 5b: Get single video by ID
    const getSingleRes = await request(app).get(`/video/get/${uploadedVideo._id}`);
    assert.strictEqual(getSingleRes.status, 200);
    assert.strictEqual(getSingleRes.body.videotitle, "Learn Next.js & MongoDB in 2026");
    console.log("   ✅ /video/get/:id returned accurate video details.");

    // 5c: Search videos by keyword
    const searchRes = await request(app).get("/video/search?q=Next.js");
    assert.strictEqual(searchRes.status, 200);
    assert(searchRes.body.length >= 1);
    assert.strictEqual(searchRes.body[0]._id, uploadedVideo._id);
    console.log(`   ✅ /video/search found matching videos for query 'Next.js'.`);

    // 5d: Filter by channel uploader
    const channelVidsRes = await request(app).get(`/video/channel/${testUser._id}`);
    assert.strictEqual(channelVidsRes.status, 200);
    assert(channelVidsRes.body.length >= 1);
    console.log(`   ✅ /video/channel/:id returned channel-specific uploads.\n`);

    // -------------------------------------------------------------
    // TEST 6: VIEW COUNTS (HANGING BUG VERIFICATION)
    // -------------------------------------------------------------
    console.log("👉 [6/10] Testing View Counts & Non-Hanging Endpoint...");
    const viewStartTime = Date.now();
    const viewRes = await request(app).post(`/history/views/${uploadedVideo._id}`);
    const viewElapsed = Date.now() - viewStartTime;

    assert.strictEqual(viewRes.status, 200, "View endpoint should respond with 200");
    assert(viewElapsed < 2000, `View request took ${viewElapsed}ms - should respond immediately without hanging`);

    // Check database increment
    const refreshedVideo = await Video.findById(uploadedVideo._id);
    assert.strictEqual(refreshedVideo.views, 1, "Video views should have incremented to 1");
    console.log(`   ✅ View count incremented to ${refreshedVideo.views} and returned in ${viewElapsed}ms.\n`);

    // -------------------------------------------------------------
    // TEST 7: LIKES & DUPLICATE PREVENTION
    // -------------------------------------------------------------
    console.log("👉 [7/10] Testing Like Toggle & Duplicate Prevention...");
    // 7a: Bob likes Alice's video
    const likeRes1 = await authedRequest
      .post(`/like/${uploadedVideo._id}`)
      .set("Authorization", "Bearer test-token-bob@example.com")
      .send({ userId: secondUser._id });

    assert.strictEqual(likeRes1.status, 200);
    assert.strictEqual(likeRes1.body.liked, true, "First toggle should like video");

    const videoAfterLike = await Video.findById(uploadedVideo._id);
    assert.strictEqual(videoAfterLike.Like, 1, "Video like count should be 1");
    console.log("   ✅ Video liked: count incremented to 1.");

    // 7b: Check like status
    const likeStatusRes = await authedRequest
      .get(`/like/status/${uploadedVideo._id}?userId=${secondUser._id}`)
      .set("Authorization", "Bearer test-token-bob@example.com");
    assert.strictEqual(likeStatusRes.body.liked, true);

    // 7c: Duplicate index verification
    const countLikes = await Like.countDocuments({ viewer: secondUser._id, videoid: uploadedVideo._id });
    assert.strictEqual(countLikes, 1, "Only 1 like document should exist");
    console.log("   ✅ Duplicate prevention verified: exactly 1 like record in MongoDB.");

    // 7d: Toggle like off
    const likeRes2 = await authedRequest
      .post(`/like/${uploadedVideo._id}`)
      .set("Authorization", "Bearer test-token-bob@example.com")
      .send({ userId: secondUser._id });

    assert.strictEqual(likeRes2.status, 200);
    assert.strictEqual(likeRes2.body.liked, false, "Second toggle should unlike video");
    const videoAfterUnlike = await Video.findById(uploadedVideo._id);
    assert.strictEqual(videoAfterUnlike.Like, 0, "Video like count should decrement back to 0.");
    console.log("   ✅ Video unliked: count decremented to 0.\n");

    // -------------------------------------------------------------
    // TEST 8: WATCH LATER
    // -------------------------------------------------------------
    console.log("👉 [8/10] Testing Watch Later Toggle & Management...");
    // 8a: Save to watch later
    const wlRes1 = await authedRequest
      .post(`/watch/${uploadedVideo._id}`)
      .set("Authorization", "Bearer test-token-bob@example.com")
      .send({ userId: secondUser._id });

    assert.strictEqual(wlRes1.status, 200);
    assert.strictEqual(wlRes1.body.watchlater, true);

    // 8b: Get user's watch later list
    const getWlRes = await request(app).get(`/watch/${secondUser._id}`);
    assert.strictEqual(getWlRes.status, 200);
    assert.strictEqual(getWlRes.body.length, 1);
    assert.strictEqual(getWlRes.body[0].videoid._id.toString(), uploadedVideo._id.toString());
    console.log("   ✅ Video added to Watch Later and retrieved with populated video data.");

    // 8c: Remove from watch later
    const delWlRes = await authedRequest
      .delete(`/watch/${uploadedVideo._id}`)
      .set("Authorization", "Bearer test-token-bob@example.com")
      .send({ userId: secondUser._id });

    assert.strictEqual(delWlRes.status, 200);
    const getWlAfterDel = await request(app).get(`/watch/${secondUser._id}`);
    assert.strictEqual(getWlAfterDel.body.length, 0);
    console.log("   ✅ Video removed from Watch Later.\n");

    // -------------------------------------------------------------
    // TEST 9: WATCH HISTORY
    // -------------------------------------------------------------
    console.log("👉 [9/10] Testing Watch History Recording & Clearing...");
    // 9a: Record history for Bob
    const histRes = await authedRequest
      .post(`/history/${uploadedVideo._id}`)
      .set("Authorization", "Bearer test-token-bob@example.com")
      .send({ userId: secondUser._id });

    assert.strictEqual(histRes.status, 200);
    assert.strictEqual(histRes.body.history, true);

    // 9b: Retrieve history
    const getHistRes = await request(app).get(`/history/${secondUser._id}`);
    assert.strictEqual(getHistRes.status, 200);
    assert.strictEqual(getHistRes.body.length, 1);
    const historyEntry = getHistRes.body[0];
    assert.strictEqual(historyEntry.videoid._id.toString(), uploadedVideo._id.toString());
    console.log("   ✅ Watch history recorded and retrieved.");

    // 9c: Delete single history item
    const delHistRes = await request(app).delete(`/history/${historyEntry._id}`);
    assert.strictEqual(delHistRes.status, 200);
    const getHistAfterDel = await request(app).get(`/history/${secondUser._id}`);
    assert.strictEqual(getHistAfterDel.body.length, 0);
    console.log("   ✅ Single history item deleted.");

    // 9d: Clear history
    await History.create({ viewer: secondUser._id, videoid: uploadedVideo._id });
    const clearHistRes = await request(app).delete(`/history/clear/${secondUser._id}`);
    assert.strictEqual(clearHistRes.status, 200);
    const countAfterClear = await History.countDocuments({ viewer: secondUser._id });
    assert.strictEqual(countAfterClear, 0);
    console.log("   ✅ Watch history cleared.\n");

    // -------------------------------------------------------------
    // TEST 10: COMMENTS CRUD & OWNERSHIP ENFORCEMENT
    // -------------------------------------------------------------
    console.log("👉 [10/10] Testing Comments CRUD & Ownership Checks...");
    // 10a: Bob posts a comment on Alice's video
    const postCommentRes = await authedRequest
      .post("/comment/postcomment")
      .set("Authorization", "Bearer test-token-bob@example.com")
      .send({
        videoid: uploadedVideo._id,
        commentbody: "Awesome tutorial, helped me understand everything!",
        userid: secondUser._id,
      });

    assert.strictEqual(postCommentRes.status, 200);
    assert(postCommentRes.body.comment, "Expected comment success");
    testComment = postCommentRes.body.data;
    assert.strictEqual(testComment.commentbody, "Awesome tutorial, helped me understand everything!");
    console.log(`   ✅ Comment posted with ID: ${testComment._id}`);

    // 10b: Retrieve comments for the video
    const getCommentsRes = await request(app).get(`/comment/${uploadedVideo._id}`);
    assert.strictEqual(getCommentsRes.status, 200);
    assert.strictEqual(getCommentsRes.body.length, 1);
    assert.strictEqual(getCommentsRes.body[0].commentbody, "Awesome tutorial, helped me understand everything!");
    console.log("   ✅ Comments retrieved for video.");

    // 10c: Bob edits his own comment
    const editCommentRes = await authedRequest
      .post(`/comment/editcomment/${testComment._id}`)
      .set("Authorization", "Bearer test-token-bob@example.com")
      .send({ commentbody: "Updated comment: Super awesome tutorial!" });

    assert.strictEqual(editCommentRes.status, 200);
    assert.strictEqual(editCommentRes.body.commentbody, "Updated comment: Super awesome tutorial!");
    console.log("   ✅ Comment updated by owner.");

    // 10d: Alice attempts to edit Bob's comment (Unauthorized)
    const unauthorizedEditRes = await authedRequest
      .post(`/comment/editcomment/${testComment._id}`)
      .set("Authorization", "Bearer test-token-alice@example.com")
      .send({ commentbody: "Malicious edit" });

    assert.strictEqual(unauthorizedEditRes.status, 403, "Editing someone else's comment must return 403");
    console.log("   ✅ Ownership security verified: cross-user comment edit rejected with 403.");

    // 10e: Bob deletes his comment
    const deleteCommentRes = await authedRequest
      .delete(`/comment/deletecomment/${testComment._id}`)
      .set("Authorization", "Bearer test-token-bob@example.com");

    assert.strictEqual(deleteCommentRes.status, 200);
    const commentsAfterDel = await Comment.findById(testComment._id);
    assert.strictEqual(commentsAfterDel, null, "Comment should be deleted from MongoDB");
    console.log("   ✅ Comment deleted successfully.\n");

    console.log("==================================================");
    console.log("   🎉 ALL 10 INTEGRATION TESTS PASSED 100%!       ");
    console.log("==================================================");
  } catch (err) {
    console.error("\n❌ TEST SUITE FAILED:", err);
    process.exitCode = 1;
  } finally {
    // Clean up isolated temporary test uploads folder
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

runTestSuite();
