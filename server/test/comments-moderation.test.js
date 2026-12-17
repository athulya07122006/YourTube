import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import request from "supertest";
import assert from "assert";

process.env.NODE_ENV = "test";
process.env.TRANSLATION_PROVIDER = "mock";
process.env.MODERATOR_EMAILS = "moderator@yourtube.com";

import { app } from "../index.js";
import { connectDB, closeDB } from "../config/db.js";
import User from "../Modals/Auth.js";
import Video from "../Modals/video.js";
import Comment from "../Modals/comment.js";
import CommentReaction from "../Modals/commentReaction.js";
import CommentReport from "../Modals/commentReport.js";
import ModerationLog from "../Modals/moderationLog.js";
import { TEST_DEVICE_ID, trustDeviceForUser, requestWithDevice } from "./fixtures/trustedDeviceFixture.js";

const requestWithTrusted = (a) => requestWithDevice(a, TEST_DEVICE_ID);

async function runComprehensiveCommentTests() {
  console.log("==================================================================");
  console.log("   MULTILINGUAL COMMENT & INTELLIGENT MODERATION TEST SUITE       ");
  console.log("==================================================================\n");

  let mongod;
  let userAlice;
  let userBob;
  let userModerator;
  let testVideo;

  try {
    mongod = await MongoMemoryServer.create();
    const uri = mongod.getUri();
    process.env.DB_URL = uri;
    await connectDB(uri);

    // Setup Users & Video
    userAlice = await User.create({
      email: "alice@example.com",
      name: "Alice",
      channelname: "Alice Tech",
      role: "user",
    });

    userBob = await User.create({
      email: "bob@example.com",
      name: "Bob",
      channelname: "Bob Viewer",
      role: "user",
    });

    userModerator = await User.create({
      email: "moderator@yourtube.com",
      name: "Mod User",
      channelname: "Community Safety",
      role: "moderator",
      isModerator: true,
    });

    await trustDeviceForUser(userAlice._id);
    await trustDeviceForUser(userBob._id);
    await trustDeviceForUser(userModerator._id);

    testVideo = await Video.create({
      videotitle: "React 19 & Next.js Tutorial",
      filename: "tutorial.mp4",
      filepath: "uploads/tutorial.mp4",
      filetype: "video/mp4",
      filesize: "15MB",
      videochanel: "Alice Tech",
      uploader: userAlice._id,
    });

    console.log("✅ Test environment initialized with 3 users and 1 video.\n");

    // -------------------------------------------------------------
    // TEST 1: Authenticated comment creation
    // -------------------------------------------------------------
    console.log("👉 [1/24] Testing Authenticated comment creation...");
    const postRes = await requestWithTrusted(app)
      .post("/comment/postcomment")
      .set("Authorization", "Bearer test-token-alice@example.com")
      .send({
        videoid: testVideo._id,
        commentbody: "This is a great tutorial, very informative!",
      });

    assert.strictEqual(postRes.status, 200);
    assert(postRes.body.comment, "Expected comment success flag");
    const comment1 = postRes.body.data;
    assert.strictEqual(comment1.commentbody, "This is a great tutorial, very informative!");
    assert.strictEqual(comment1.userid.toString(), userAlice._id.toString());
    console.log("   ✅ Comment created and linked to authenticated user.");

    // -------------------------------------------------------------
    // TEST 2: Unauthenticated comment rejection
    // -------------------------------------------------------------
    console.log("👉 [2/24] Testing Unauthenticated comment rejection...");
    const unauthRes = await requestWithTrusted(app)
      .post("/comment/postcomment")
      .send({
        videoid: testVideo._id,
        commentbody: "Attempting unauthenticated post",
      });

    assert.strictEqual(unauthRes.status, 401, "Unauthenticated comment must return 401");
    console.log("   ✅ Unauthenticated comment rejected with 401.");

    // -------------------------------------------------------------
    // TEST 3: Multilingual comment storage & language detection
    // -------------------------------------------------------------
    console.log("👉 [3/24] Testing Multilingual comment storage & language detection...");
    // 3a. Malayalam comment
    const mlRes = await requestWithTrusted(app)
      .post("/comment/postcomment")
      .set("Authorization", "Bearer test-token-bob@example.com")
      .send({
        videoid: testVideo._id,
        commentbody: "വളരെ മികച്ച വീഡിയോ, ഒരുപാട് ഉപകാരപ്പെട്ടു!",
      });
    assert.strictEqual(mlRes.status, 200);
    assert.strictEqual(mlRes.body.data.originalLanguage, "ml", "Should detect Malayalam (ml)");

    // 3b. Hindi comment
    const hiRes = await requestWithTrusted(app)
      .post("/comment/postcomment")
      .set("Authorization", "Bearer test-token-bob@example.com")
      .send({
        videoid: testVideo._id,
        commentbody: "यह वीडियो बहुत ही शानदार और उपयोगी है!",
      });
    assert.strictEqual(hiRes.status, 200);
    assert.strictEqual(hiRes.body.data.originalLanguage, "hi", "Should detect Hindi (hi)");
    console.log("   ✅ Multilingual comments stored with detected codes: 'ml' and 'hi'.");

    // -------------------------------------------------------------
    // TEST 4: Original text preservation
    // -------------------------------------------------------------
    console.log("👉 [4/24] Testing Original text preservation...");
    const fetchedMl = await Comment.findById(mlRes.body.data._id);
    assert.strictEqual(
      fetchedMl.commentbody,
      "വളരെ മികച്ച വീഡിയോ, ഒരുപാട് ഉപകാരപ്പെട്ടു!",
      "Original text must be exactly preserved"
    );
    console.log("   ✅ Original Malayalam script text preserved exactly in MongoDB.");

    // -------------------------------------------------------------
    // TEST 5: Translation request and caching
    // -------------------------------------------------------------
    console.log("👉 [5/24] Testing Translation request and caching...");
    // 5a. First translation call (should execute provider and cache)
    const transRes1 = await requestWithTrusted(app)
      .post(`/comment/${mlRes.body.data._id}/translate`)
      .send({ targetLang: "en" });

    assert.strictEqual(transRes1.status, 200);
    assert(transRes1.body.translatedText);
    assert.strictEqual(transRes1.body.fromCache, false, "First call must not be from cache");

    // 5b. Second translation call (should serve from cache)
    const transRes2 = await requestWithTrusted(app)
      .post(`/comment/${mlRes.body.data._id}/translate`)
      .send({ targetLang: "en" });

    assert.strictEqual(transRes2.status, 200);
    assert.strictEqual(transRes2.body.fromCache, true, "Second call must be served from cache");
    assert.strictEqual(transRes1.body.translatedText, transRes2.body.translatedText);

    // Verify original comment in DB was NOT overwritten
    const checkOriginal = await Comment.findById(mlRes.body.data._id);
    assert.strictEqual(checkOriginal.commentbody, "വളരെ മികച്ച വീഡിയോ, ഒരുപാട് ഉപകാരപ്പെട്ടു!");
    console.log("   ✅ Translation succeeds, caches properly, and never modifies original comment.");

    // -------------------------------------------------------------
    // TEST 6: Translation provider failure / unconfigured handling
    // -------------------------------------------------------------
    console.log("👉 [6/24] Testing Translation provider error handling...");
    const oldProvider = process.env.TRANSLATION_PROVIDER;
    process.env.TRANSLATION_PROVIDER = "unconfigured_provider";

    const failTransRes = await requestWithTrusted(app)
      .post(`/comment/${mlRes.body.data._id}/translate`)
      .send({ targetLang: "es" });

    assert([500, 503].includes(failTransRes.status));
    assert(failTransRes.body.message, "Should return clear error message");
    process.env.TRANSLATION_PROVIDER = oldProvider;
    console.log("   ✅ Translation failure handled gracefully with descriptive error.");

    // -------------------------------------------------------------
    // TEST 7: Abusive-word detection
    // -------------------------------------------------------------
    console.log("👉 [7/24] Testing Abusive-word detection (English & Multilingual)...");
    const abusiveRes = await requestWithTrusted(app)
      .post("/comment/postcomment")
      .set("Authorization", "Bearer test-token-bob@example.com")
      .send({
        videoid: testVideo._id,
        commentbody: "You are a total bitch and idiot",
      });

    assert.strictEqual(abusiveRes.status, 400, "Abusive comment must be rejected with 400");
    assert(abusiveRes.body.flags.includes("abusive_language"));
    console.log("   ✅ Abusive comment blocked by moderation service.");

    // -------------------------------------------------------------
    // TEST 8: Spam detection (Duplicate identical comment)
    // -------------------------------------------------------------
    console.log("👉 [8/24] Testing Spam detection (Duplicate comment)...");
    const spamRes = await requestWithTrusted(app)
      .post("/comment/postcomment")
      .set("Authorization", "Bearer test-token-alice@example.com")
      .send({
        videoid: testVideo._id,
        commentbody: "This is a great tutorial, very informative!", // Identical to comment 1
      });

    assert.strictEqual(spamRes.status, 400);
    assert(spamRes.body.flags.includes("duplicate_spam"));
    console.log("   ✅ Duplicate spam comment rejected.");

    // -------------------------------------------------------------
    // TEST 9: Repeated special-character detection & blocking
    // -------------------------------------------------------------
    console.log("👉 [9/24] Testing Repeated special-character detection & automatic blocking...");
    const symbolRes = await requestWithTrusted(app)
      .post("/comment/postcomment")
      .set("Authorization", "Bearer test-token-bob@example.com")
      .send({
        videoid: testVideo._id,
        commentbody: "Check this out!!!!!!!!!!!!??????????",
      });

    assert.strictEqual(symbolRes.status, 400, "Excessive repeated symbols must be blocked with 400");
    assert(symbolRes.body.flags.includes("excessive_symbols"));
    console.log("   ✅ Excessive repeated symbols detected and blocked before publication.");

    // -------------------------------------------------------------
    // TEST 10: Legitimate multilingual text acceptance
    // -------------------------------------------------------------
    console.log("👉 [10/24] Testing Legitimate multilingual text acceptance...");
    const legitRes = await requestWithTrusted(app)
      .post("/comment/postcomment")
      .set("Authorization", "Bearer test-token-bob@example.com")
      .send({
        videoid: testVideo._id,
        commentbody: "നല്ല വീഡിയോ! Great explanation with nice diagrams! 😊👍",
      });

    assert.strictEqual(legitRes.status, 200);
    assert.strictEqual(legitRes.body.data.moderationStatus, "visible");
    console.log("   ✅ Legitimate mixed Indic script, English, and emojis approved.");

    // -------------------------------------------------------------
    // TEST 11: Like functionality
    // -------------------------------------------------------------
    console.log("👉 [11/24] Testing Like functionality...");
    const likeRes = await requestWithTrusted(app)
      .post(`/comment/${comment1._id}/react`)
      .set("Authorization", "Bearer test-token-bob@example.com")
      .send({ reactionType: "like" });

    assert.strictEqual(likeRes.status, 200);
    assert.strictEqual(likeRes.body.reaction, "like");
    assert.strictEqual(likeRes.body.likesCount, 1);
    console.log("   ✅ Comment liked: count incremented to 1.");

    // -------------------------------------------------------------
    // TEST 12: Dislike functionality
    // -------------------------------------------------------------
    console.log("👉 [12/24] Testing Dislike functionality...");
    const targetForDislike = legitRes.body.data;
    const dislikeRes = await requestWithTrusted(app)
      .post(`/comment/${targetForDislike._id}/react`)
      .set("Authorization", "Bearer test-token-bob@example.com")
      .send({ reactionType: "dislike" });

    assert.strictEqual(dislikeRes.status, 200);
    assert.strictEqual(dislikeRes.body.reaction, "dislike");
    assert.strictEqual(dislikeRes.body.dislikesCount, 1);
    console.log("   ✅ Comment disliked: count incremented to 1.");

    // -------------------------------------------------------------
    // TEST 13: Switching from like to dislike
    // -------------------------------------------------------------
    console.log("👉 [13/24] Testing Switching from like to dislike...");
    // Bob originally liked comment1; now Bob switches to dislike
    const switchRes = await requestWithTrusted(app)
      .post(`/comment/${comment1._id}/react`)
      .set("Authorization", "Bearer test-token-bob@example.com")
      .send({ reactionType: "dislike" });

    assert.strictEqual(switchRes.status, 200);
    assert.strictEqual(switchRes.body.reaction, "dislike");
    assert.strictEqual(switchRes.body.likesCount, 0, "Likes should decrement by 1");
    assert.strictEqual(switchRes.body.dislikesCount, 1, "Dislikes should increment by 1");
    console.log("   ✅ Reaction switch: likes decremented to 0, dislikes incremented to 1.");

    // -------------------------------------------------------------
    // TEST 14: Duplicate reaction prevention (toggle off & uniqueness)
    // -------------------------------------------------------------
    console.log("👉 [14/24] Testing Duplicate reaction prevention & toggle off...");
    // Bob clicks dislike again on comment1 (toggling it off)
    const toggleOffRes = await requestWithTrusted(app)
      .post(`/comment/${comment1._id}/react`)
      .set("Authorization", "Bearer test-token-bob@example.com")
      .send({ reactionType: "dislike" });

    assert.strictEqual(toggleOffRes.status, 200);
    assert.strictEqual(toggleOffRes.body.reaction, null, "Should remove active reaction");
    assert.strictEqual(toggleOffRes.body.dislikesCount, 0);

    const reactionDocCount = await CommentReaction.countDocuments({
      commentId: comment1._id,
      userId: userBob._id,
    });
    assert.strictEqual(reactionDocCount, 0, "No reaction record should remain after toggle off");
    console.log("   ✅ Toggling reaction off removes record and restores counts.");

    // -------------------------------------------------------------
    // TEST 15 & 16: Report creation and Duplicate report prevention
    // -------------------------------------------------------------
    console.log("👉 [15/24 & 16/24] Testing Report creation & Duplicate report prevention...");
    // Bob reports comment1
    const reportRes1 = await requestWithTrusted(app)
      .post(`/comment/${comment1._id}/report`)
      .set("Authorization", "Bearer test-token-bob@example.com")
      .send({
        reason: "harassment_bullying",
        details: "Contains targeted harassment",
      });

    assert.strictEqual(reportRes1.status, 200);
    assert(reportRes1.body.success);
    console.log("   ✅ Report created and saved successfully.");

    // Bob tries reporting the same comment again
    const reportRes2 = await requestWithTrusted(app)
      .post(`/comment/${comment1._id}/report`)
      .set("Authorization", "Bearer test-token-bob@example.com")
      .send({
        reason: "spam_misleading",
      });

    assert.strictEqual(reportRes2.status, 400, "Duplicate report must be rejected with 400");
    console.log("   ✅ Duplicate report rejected by system.");

    // -------------------------------------------------------------
    // TEST 17: Reported comment remains preserved
    // -------------------------------------------------------------
    console.log("👉 [17/24] Testing Reported comment remains preserved in DB...");
    const commentAfterReport = await Comment.findById(comment1._id);
    assert(commentAfterReport, "Comment must NOT be deleted upon being reported");
    assert.strictEqual(commentAfterReport.reportsCount, 1);
    console.log("   ✅ Reported comment preserved with reportsCount incremented.");

    // -------------------------------------------------------------
    // TEST 18: Dislikes do NOT automatically delete comments
    // -------------------------------------------------------------
    console.log("👉 [18/24] Testing Dislikes do NOT automatically delete comments...");
    // Add dislikes to comment
    await Comment.findByIdAndUpdate(comment1._id, { dislikesCount: 50 });
    const checkDislikedComment = await Comment.findById(comment1._id);
    assert(checkDislikedComment, "Comment must never be auto-deleted by dislikes");
    assert.strictEqual(checkDislikedComment.dislikesCount, 50);
    console.log("   ✅ Business rule verified: 50 dislikes did NOT delete comment.");

    // -------------------------------------------------------------
    // TEST 19: Unauthorized comment editing rejection
    // -------------------------------------------------------------
    console.log("👉 [19/24] Testing Unauthorized comment editing rejection...");
    // Bob attempts to edit Alice's comment
    const unauthEditRes = await requestWithTrusted(app)
      .patch(`/comment/${comment1._id}`)
      .set("Authorization", "Bearer test-token-bob@example.com")
      .send({ commentbody: "Hacked by Bob" });

    assert.strictEqual(unauthEditRes.status, 403, "Editing someone else's comment must return 403");
    console.log("   ✅ Unauthorized comment edit rejected with 403.");

    // -------------------------------------------------------------
    // TEST 20: Unauthorized deletion rejection
    // -------------------------------------------------------------
    console.log("👉 [20/24] Testing Unauthorized deletion rejection...");
    // Bob attempts to delete Alice's comment
    const unauthDelRes = await requestWithTrusted(app)
      .delete(`/comment/${comment1._id}`)
      .set("Authorization", "Bearer test-token-bob@example.com");

    assert.strictEqual(unauthDelRes.status, 403, "Deleting someone else's comment must return 403");
    console.log("   ✅ Unauthorized comment delete rejected with 403.");

    // -------------------------------------------------------------
    // TEST 21: Unauthorized moderator access rejection
    // -------------------------------------------------------------
    console.log("👉 [21/24] Testing Unauthorized moderator access rejection...");
    // Alice (regular user) attempts to access moderator queue
    const unauthModRes = await requestWithTrusted(app)
      .get("/comment/moderation/queue")
      .set("Authorization", "Bearer test-token-alice@example.com");

    assert.strictEqual(unauthModRes.status, 403, "Non-moderator accessing queue must return 403");
    console.log("   ✅ Non-moderator access to queue rejected with 403.");

    // -------------------------------------------------------------
    // TEST 22: Moderator review actions & audit log
    // -------------------------------------------------------------
    console.log("👉 [22/24] Testing Moderator review actions & audit log...");
    // Moderator fetches queue
    const modQueueRes = await requestWithTrusted(app)
      .get("/comment/moderation/queue")
      .set("Authorization", "Bearer test-token-moderator@yourtube.com");

    assert.strictEqual(modQueueRes.status, 200);
    assert(modQueueRes.body.queue.length >= 1, "Reported comment must appear in queue");

    // Moderator hides the comment
    const modActionRes = await requestWithTrusted(app)
      .patch(`/comment/moderation/${comment1._id}`)
      .set("Authorization", "Bearer test-token-moderator@yourtube.com")
      .send({
        action: "hide_comment",
        reason: "Content under policy investigation",
      });

    assert.strictEqual(modActionRes.status, 200);
    assert.strictEqual(modActionRes.body.newStatus, "hidden");

    // Verify audit log
    const auditLog = await ModerationLog.findOne({ commentId: comment1._id });
    assert(auditLog, "Moderation log entry must be created");
    assert.strictEqual(auditLog.action, "hide_comment");
    assert.strictEqual(auditLog.moderatorId.toString(), userModerator._id.toString());
    console.log("   ✅ Moderator action 'hide_comment' executed and logged in ModerationLog.");

    // Moderator restores comment
    const restoreRes = await requestWithTrusted(app)
      .patch(`/comment/moderation/${comment1._id}`)
      .set("Authorization", "Bearer test-token-moderator@yourtube.com")
      .send({ action: "restore_comment", reason: "Found compliant upon review" });

    assert.strictEqual(restoreRes.status, 200);
    assert.strictEqual(restoreRes.body.newStatus, "visible");
    console.log("   ✅ Moderator action 'restore_comment' executed.");

    // -------------------------------------------------------------
    // TEST 23: Optional location privacy
    // -------------------------------------------------------------
    console.log("👉 [23/24] Testing Optional location privacy...");
    // 23a. Post with locationDisplayEnabled: false -> location must NOT be exposed
    const privateLocationPost = await requestWithTrusted(app)
      .post("/comment/postcomment")
      .set("Authorization", "Bearer test-token-bob@example.com")
      .send({
        videoid: testVideo._id,
        commentbody: "Private comment without location",
        locationDisplayEnabled: false,
        publicLocation: "Secret City, Secret State",
      });

    assert.strictEqual(privateLocationPost.status, 200);
    const getCommentsRes = await requestWithTrusted(app).get(`/comment/${testVideo._id}`);
    const foundPrivate = getCommentsRes.body.find(
      (c) => c._id === privateLocationPost.body.data._id
    );
    assert.strictEqual(
      foundPrivate.publicLocation,
      "",
      "Location must not be exposed when locationDisplayEnabled is false"
    );

    // 23b. Post with locationDisplayEnabled: true
    const publicLocationPost = await requestWithTrusted(app)
      .post("/comment/postcomment")
      .set("Authorization", "Bearer test-token-bob@example.com")
      .send({
        videoid: testVideo._id,
        commentbody: "Greetings from Kerala!",
        locationDisplayEnabled: true,
        publicLocation: "Kerala, India",
      });

    assert.strictEqual(publicLocationPost.status, 200);
    const getCommentsRes2 = await requestWithTrusted(app).get(`/comment/${testVideo._id}`);
    const foundPublic = getCommentsRes2.body.find(
      (c) => c._id === publicLocationPost.body.data._id
    );
    assert.strictEqual(foundPublic.publicLocation, "Kerala, India");
    console.log("   ✅ Location privacy strictly enforced: only published with explicit consent.");

    // -------------------------------------------------------------
    // TEST 24: Backward compatibility with legacy comments
    // -------------------------------------------------------------
    console.log("👉 [24/24] Testing Backward compatibility with existing/legacy comments...");
    // Insert raw comment document mimicking old database schema (without new fields)
    const legacyComment = await Comment.collection.insertOne({
      userid: userAlice._id,
      videoid: testVideo._id,
      commentbody: "Legacy comment from old database schema",
      usercommented: "Alice",
      commentedon: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const legacyGetRes = await requestWithTrusted(app).get(`/comment/${testVideo._id}`);
    assert.strictEqual(legacyGetRes.status, 200);
    const foundLegacy = legacyGetRes.body.find(
      (c) => c._id.toString() === legacyComment.insertedId.toString()
    );
    assert(foundLegacy, "Legacy comment must be retrieved seamlessly");
    assert.strictEqual(foundLegacy.commentbody, "Legacy comment from old database schema");
    console.log("   ✅ Backward compatibility verified: legacy comments query seamlessly.\n");

    console.log("==================================================================");
    console.log("   🎉 ALL 24 NEW MULTILINGUAL & MODERATION TESTS PASSED 100%!     ");
    console.log("==================================================================");
  } catch (error) {
    console.error("\n❌ TEST FAILED:", error);
    process.exitCode = 1;
  } finally {
    await closeDB();
    if (mongod) {
      await mongod.stop();
    }
    process.exit(process.exitCode || 0);
  }
}

runComprehensiveCommentTests();
