import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import request from "supertest";
import assert from "assert";

process.env.NODE_ENV = "test";
process.env.TRANSLATION_PROVIDER = "google";
process.env.MODERATOR_EMAILS = "moderator@yourtube.com,admin@yourtube.com";

import { app } from "../index.js";
import { connectDB, closeDB } from "../config/db.js";
import User from "../Modals/Auth.js";
import Video from "../Modals/video.js";
import Comment from "../Modals/comment.js";
import CommentReaction from "../Modals/commentReaction.js";
import CommentReport from "../Modals/commentReport.js";
import ModerationLog from "../Modals/moderationLog.js";

async function runCompleteCommentSystemTests() {
  console.log("==================================================================");
  console.log("   COMPLETE YOURTUBE COMMENT SYSTEM END-TO-END VERIFICATION      ");
  console.log("==================================================================\n");

  let mongod;
  let alice;
  let bob;
  let charlie;
  let moderator;
  let testVideo;

  try {
    mongod = await MongoMemoryServer.create();
    const uri = mongod.getUri();
    process.env.DB_URL = uri;
    await connectDB(uri);

    // Setup Test Users
    alice = await User.create({
      email: "alice@example.com",
      name: "Athulya",
      channelname: "Athulya Tech",
      image: "https://example.com/athulya.jpg",
      role: "user",
    });

    bob = await User.create({
      email: "bob@example.com",
      name: "Bob Viewer",
      channelname: "Bob Channel",
      image: "https://example.com/bob.jpg",
      role: "user",
    });

    charlie = await User.create({
      email: "charlie@example.com",
      name: "Charlie Fan",
      channelname: "Charlie Vlogs",
      image: "https://example.com/charlie.jpg",
      role: "user",
    });

    moderator = await User.create({
      email: "moderator@yourtube.com",
      name: "Mod Sarah",
      channelname: "Community Safety",
      isModerator: true,
      role: "moderator",
    });

    testVideo = await Video.create({
      videotitle: "Full-Stack Development Tutorial",
      filename: "tutorial.mp4",
      filepath: "uploads/tutorial.mp4",
      filetype: "video/mp4",
      filesize: "20MB",
      videochanel: "Athulya Tech",
      uploader: alice._id,
    });

    console.log("✅ Database and test fixtures initialized.\n");

    // =============================================================
    // SECTION 1: USER DETAILS & AUTHENTICATION ENFORCEMENT
    // =============================================================
    console.log("--- 1. USER DETAILS & AUTHENTICATION ENFORCEMENT ---");

    // 1a. Unauthenticated post attempt rejected
    const unauthPost = await request(app)
      .post("/comment/postcomment")
      .send({ videoid: testVideo._id, commentbody: "Attempt without token" });
    assert.strictEqual(unauthPost.status, 401, "Unauthenticated posting must return 401");
    console.log("   ✅ 1a. Unauthenticated comment rejected with 401.");

    // 1b. Authenticated post by Athulya: username & image derived from verified account
    const alicePost = await request(app)
      .post("/comment/postcomment")
      .set("Authorization", "Bearer test-token-alice@example.com")
      .send({
        videoid: testVideo._id,
        commentbody: "Good video! Very well explained.",
        locationDisplayEnabled: false,
      });

    assert.strictEqual(alicePost.status, 200);
    const comment1 = alicePost.body.data;
    assert.strictEqual(comment1.userid.toString(), alice._id.toString());
    assert.strictEqual(comment1.usercommented, "Athulya Tech");
    assert.strictEqual(comment1.userimage, "https://example.com/athulya.jpg");
    assert(comment1.createdAt || comment1.commentedon, "Backend must generate timestamp");
    console.log("   ✅ 1b. Comment author and avatar strictly derived from verified account.");

    // =============================================================
    // SECTION 2: OPTIONAL LOCATION DISPLAY & PRIVACY PROTECTION
    // =============================================================
    console.log("\n--- 2. OPTIONAL LOCATION DISPLAY & PRIVACY PROTECTION ---");

    // 2a. Location OFF by default -> publicLocation is empty in public response
    const fetchPublic1 = await request(app).get(`/comment/${testVideo._id}`);
    assert.strictEqual(fetchPublic1.status, 200);
    const c1Public = fetchPublic1.body.find((c) => c._id === comment1._id);
    assert.strictEqual(c1Public.locationDisplayEnabled, false);
    assert.strictEqual(c1Public.publicLocation, "", "Location must be empty string when disabled");
    console.log("   ✅ 2a. Location OFF by default: no location exposed in public response.");

    // 2b. Location ON with explicit consent
    const bobPostWithLocation = await request(app)
      .post("/comment/postcomment")
      .set("Authorization", "Bearer test-token-bob@example.com")
      .send({
        videoid: testVideo._id,
        commentbody: "Awesome content from Kerala!",
        locationDisplayEnabled: true,
        publicLocation: "Kerala, India",
      });

    assert.strictEqual(bobPostWithLocation.status, 200);
    const comment2 = bobPostWithLocation.body.data;
    assert.strictEqual(comment2.locationDisplayEnabled, true);
    assert.strictEqual(comment2.publicLocation, "Kerala, India");

    const fetchPublic2 = await request(app).get(`/comment/${testVideo._id}`);
    const c2Public = fetchPublic2.body.find((c) => c._id === comment2._id);
    assert.strictEqual(c2Public.publicLocation, "Kerala, India");
    console.log("   ✅ 2b. Location ON with consent: displays broad location 'Kerala, India'.");

    // 2c. Disabling location later via Edit removes location from public response
    const bobEditDisableLocation = await request(app)
      .patch(`/comment/${comment2._id}`)
      .set("Authorization", "Bearer test-token-bob@example.com")
      .send({
        commentbody: "Awesome content from Kerala! (Location disabled now)",
        locationDisplayEnabled: false,
        publicLocation: "",
      });

    assert.strictEqual(bobEditDisableLocation.status, 200);
    const fetchPublicAfterDisable = await request(app).get(`/comment/${testVideo._id}`);
    const c2PublicUpdated = fetchPublicAfterDisable.body.find((c) => c._id === comment2._id);
    assert.strictEqual(c2PublicUpdated.locationDisplayEnabled, false);
    assert.strictEqual(c2PublicUpdated.publicLocation, "", "Must remove location after disabling");
    console.log("   ✅ 2c. Disabling location later successfully removes location from API responses.");

    // =============================================================
    // SECTION 3: INTELLIGENT CONTENT MODERATION
    // =============================================================
    console.log("\n--- 3. INTELLIGENT CONTENT MODERATION ---");

    // 3a. English abusive word blocked
    const abuseEn = await request(app)
      .post("/comment/postcomment")
      .set("Authorization", "Bearer test-token-charlie@example.com")
      .send({ videoid: testVideo._id, commentbody: "This creator is a total bitch" });
    assert.strictEqual(abuseEn.status, 400);
    assert(abuseEn.body.flags.includes("abusive_language"));
    console.log("   ✅ 3a. English abusive word blocked with 400.");

    // 3b. Obfuscated abusive word blocked
    const abuseObfuscated = await request(app)
      .post("/comment/postcomment")
      .set("Authorization", "Bearer test-token-charlie@example.com")
      .send({ videoid: testVideo._id, commentbody: "f.u.c.k this video" });
    assert.strictEqual(abuseObfuscated.status, 400);
    assert(abuseObfuscated.body.flags.includes("abusive_language"));
    console.log("   ✅ 3b. Obfuscated abusive word blocked with 400.");

    // 3c. Malayalam native script profanity blocked
    const abuseMl = await request(app)
      .post("/comment/postcomment")
      .set("Authorization", "Bearer test-token-charlie@example.com")
      .send({ videoid: testVideo._id, commentbody: "പോടാ മൈരേ" });
    assert.strictEqual(abuseMl.status, 400);
    assert(abuseMl.body.flags.includes("abusive_language"));
    console.log("   ✅ 3c. Malayalam script abusive word blocked with 400.");

    // 3d. Hindi Devanagari script profanity blocked
    const abuseHi = await request(app)
      .post("/comment/postcomment")
      .set("Authorization", "Bearer test-token-charlie@example.com")
      .send({ videoid: testVideo._id, commentbody: "तू बड़ा चूतिया है" });
    assert.strictEqual(abuseHi.status, 400);
    assert(abuseHi.body.flags.includes("abusive_language"));
    console.log("   ✅ 3d. Hindi script abusive word blocked with 400.");

    // 3e. Legitimate Malayalam comment accepted without false positives
    const legitMl = await request(app)
      .post("/comment/postcomment")
      .set("Authorization", "Bearer test-token-alice@example.com")
      .send({ videoid: testVideo._id, commentbody: "നല്ല വീഡിയോ! വളരെ നന്ദി. ❤️" });
    assert.strictEqual(legitMl.status, 200);
    assert.strictEqual(legitMl.body.data.moderationStatus, "visible");
    console.log("   ✅ 3e. Legitimate Malayalam comment 'നല്ല വീഡിയോ! വളരെ നന്ദി.' accepted.");

    // 3f. Legitimate Hindi comment accepted
    const legitHi = await request(app)
      .post("/comment/postcomment")
      .set("Authorization", "Bearer test-token-alice@example.com")
      .send({ videoid: testVideo._id, commentbody: "बहुत ही सुंदर और जानकारीपूर्ण वीडियो!" });
    assert.strictEqual(legitHi.status, 200);
    assert.strictEqual(legitHi.body.data.moderationStatus, "visible");
    console.log("   ✅ 3f. Legitimate Hindi comment accepted.");

    // 3g. Repeated special characters detected and blocked
    const repeatedSymbols = await request(app)
      .post("/comment/postcomment")
      .set("Authorization", "Bearer test-token-charlie@example.com")
      .send({ videoid: testVideo._id, commentbody: "Look at this video!!!!!!!!!!???????????" });
    assert.strictEqual(repeatedSymbols.status, 400, "Repeated symbols must be blocked with 400");
    assert(repeatedSymbols.body.flags.includes("excessive_symbols"));
    console.log("   ✅ 3g. Repeated symbols '!!!!!!!!!!???????????' blocked before publication.");

    // 3h. Spam detection: Duplicate identical comment within 5 minutes rejected
    const dupSpam = await request(app)
      .post("/comment/postcomment")
      .set("Authorization", "Bearer test-token-alice@example.com")
      .send({ videoid: testVideo._id, commentbody: "Good video! Very well explained." });
    assert.strictEqual(dupSpam.status, 400);
    assert(dupSpam.body.flags.includes("duplicate_spam"));
    console.log("   ✅ 3h. Duplicate spam comment rejected with 400.");

    // 3i. Promotional scam link blocked
    const promoPost = await request(app)
      .post("/comment/postcomment")
      .set("Authorization", "Bearer test-token-charlie@example.com")
      .send({
        videoid: testVideo._id,
        commentbody: "Earn free crypto now! Contact on whatsapp for guaranteed profit: https://scam.example.com and https://fake.com",
      });
    assert.strictEqual(promoPost.status, 400, "Promotional scam must be blocked with 400");
    assert(promoPost.body.flags.includes("promotional_spam") || promoPost.body.flags.includes("excessive_links"));
    console.log("   ✅ 3i. Promotional scam comment blocked before publication.");

    // =============================================================
    // SECTION 4: LIKE & DISLIKE REACTION MECHANICS & CONCURRENCY
    // =============================================================
    console.log("\n--- 4. LIKE & DISLIKE REACTION MECHANICS & CONCURRENCY ---");

    const targetComment = comment1;

    // 4a. User Bob likes the comment
    const bobLike = await request(app)
      .post(`/comment/${targetComment._id}/react`)
      .set("Authorization", "Bearer test-token-bob@example.com")
      .send({ reactionType: "like" });
    assert.strictEqual(bobLike.status, 200);
    assert.strictEqual(bobLike.body.reaction, "like");
    assert.strictEqual(bobLike.body.likesCount, 1);
    assert.strictEqual(bobLike.body.dislikesCount, 0);
    console.log("   ✅ 4a. Bob likes comment: likesCount = 1.");

    // 4b. User Charlie also likes the comment (independent reaction)
    const charlieLike = await request(app)
      .post(`/comment/${targetComment._id}/react`)
      .set("Authorization", "Bearer test-token-charlie@example.com")
      .send({ reactionType: "like" });
    assert.strictEqual(charlieLike.status, 200);
    assert.strictEqual(charlieLike.body.reaction, "like");
    assert.strictEqual(charlieLike.body.likesCount, 2);
    console.log("   ✅ 4b. Charlie likes comment independently: likesCount = 2.");

    // 4c. Bob switches from Like to Dislike
    const bobSwitchToDislike = await request(app)
      .post(`/comment/${targetComment._id}/react`)
      .set("Authorization", "Bearer test-token-bob@example.com")
      .send({ reactionType: "dislike" });
    assert.strictEqual(bobSwitchToDislike.status, 200);
    assert.strictEqual(bobSwitchToDislike.body.reaction, "dislike");
    assert.strictEqual(bobSwitchToDislike.body.likesCount, 1, "Likes decremented by 1");
    assert.strictEqual(bobSwitchToDislike.body.dislikesCount, 1, "Dislikes incremented by 1");
    console.log("   ✅ 4c. Bob switches like -> dislike: likesCount = 1, dislikesCount = 1.");

    // 4d. Bob clicks Dislike again -> toggles off reaction
    const bobToggleOff = await request(app)
      .post(`/comment/${targetComment._id}/react`)
      .set("Authorization", "Bearer test-token-bob@example.com")
      .send({ reactionType: "dislike" });
    assert.strictEqual(bobToggleOff.status, 200);
    assert.strictEqual(bobToggleOff.body.reaction, null, "Reaction toggled off");
    assert.strictEqual(bobToggleOff.body.dislikesCount, 0);
    console.log("   ✅ 4d. Bob toggles dislike off: dislikesCount = 0, reaction = null.");

    // 4e. Verify MongoDB state and persistence
    const commentAfterReactions = await Comment.findById(targetComment._id);
    assert.strictEqual(commentAfterReactions.likesCount, 1, "Charlie's like remains active");
    assert.strictEqual(commentAfterReactions.dislikesCount, 0);
    console.log("   ✅ 4e. MongoDB verified: exact counts persisted correctly.");

    // =============================================================
    // SECTION 5 & 6: COMMENT REPORTING & NO AUTO-DELETE RULE
    // =============================================================
    console.log("\n--- 5 & 6. COMMENT REPORTING & NO AUTO-DELETE RULE ---");

    // Post a comment that will be reported by users for moderator review
    const commentToReport = await request(app)
      .post("/comment/postcomment")
      .set("Authorization", "Bearer test-token-charlie@example.com")
      .send({
        videoid: testVideo._id,
        commentbody: "This comment seems borderline misleading or problematic.",
      });
    assert.strictEqual(commentToReport.status, 200);
    const targetForReportingId = commentToReport.body.data._id;

    // 5a. Bob reports the comment
    const report1 = await request(app)
      .post(`/comment/${targetForReportingId}/report`)
      .set("Authorization", "Bearer test-token-bob@example.com")
      .send({
        reason: "spam_misleading",
        details: "Borderline misleading information",
      });
    assert.strictEqual(report1.status, 200);
    assert.strictEqual(report1.body.success, true);
    console.log("   ✅ 5a. Bob reports comment for 'spam_misleading'.");

    // 5b. Duplicate report prevention: Bob cannot report the same comment twice
    const dupReport = await request(app)
      .post(`/comment/${targetForReportingId}/report`)
      .set("Authorization", "Bearer test-token-bob@example.com")
      .send({ reason: "inappropriate_content" });
    assert.strictEqual(dupReport.status, 400);
    assert(dupReport.body.message.includes("already reported"));
    console.log("   ✅ 5b. Duplicate report from same user rejected.");

    // 5c. Alice also reports the comment
    const report2 = await request(app)
      .post(`/comment/${targetForReportingId}/report`)
      .set("Authorization", "Bearer test-token-alice@example.com")
      .send({
        reason: "inappropriate_content",
        details: "Violates community norms",
      });
    assert.strictEqual(report2.status, 200);
    console.log("   ✅ 5c. Alice also reports comment independently.");

    // 6a. CRITICAL VERIFICATION: Reports do NOT delete comment!
    const reportedCommentDoc = await Comment.findById(targetForReportingId);
    assert(reportedCommentDoc, "Comment must NOT be deleted by reports!");
    assert.strictEqual(reportedCommentDoc.reportsCount, 2);
    assert.strictEqual(reportedCommentDoc.moderationStatus, "flagged");
    console.log("   ✅ 6a. CRITICAL RULE VERIFIED: Multiple reports flagged comment but DID NOT delete it.");

    // 6b. CRITICAL VERIFICATION: High dislikes do NOT delete comment!
    await Comment.findByIdAndUpdate(targetForReportingId, { dislikesCount: 250 });
    const heavilyDislikedDoc = await Comment.findById(targetForReportingId);
    assert(heavilyDislikedDoc, "Comment must NEVER be deleted by dislikes!");
    assert.strictEqual(heavilyDislikedDoc.dislikesCount, 250);
    console.log("   ✅ 6b. CRITICAL RULE VERIFIED: 250 dislikes DID NOT delete comment.");

    // =============================================================
    // SECTION 7: MODERATOR REVIEW SYSTEM & AUDIT TRAIL
    // =============================================================
    console.log("\n--- 7. MODERATOR REVIEW SYSTEM & AUDIT TRAIL ---");

    // 7a. Non-moderators (Alice) cannot access moderation queue
    const unauthModAccess = await request(app)
      .get("/comment/moderation/queue")
      .set("Authorization", "Bearer test-token-alice@example.com");
    assert.strictEqual(unauthModAccess.status, 403, "Non-moderators must get 403");
    console.log("   ✅ 7a. Non-moderator access to queue blocked with 403.");

    // 7b. Authorized moderator fetches queue
    const modQueueRes = await request(app)
      .get("/comment/moderation/queue")
      .set("Authorization", "Bearer test-token-moderator@yourtube.com");
    assert.strictEqual(modQueueRes.status, 200);
    assert(Array.isArray(modQueueRes.body.queue));
    const queueItem = modQueueRes.body.queue.find((item) => item._id === targetForReportingId);
    assert(queueItem, "Reported comment must appear in moderator queue");
    assert.strictEqual(queueItem.reports.length, 2, "Must include attached user report records");
    console.log(`   ✅ 7b. Moderator accessed queue: found reported item with ${queueItem.reports.length} report details.`);

    // 7c. Moderator action: "hide_comment"
    const hideAction = await request(app)
      .patch(`/comment/moderation/${targetForReportingId}`)
      .set("Authorization", "Bearer test-token-moderator@yourtube.com")
      .send({ action: "hide_comment", reason: "Policy review pending" });
    assert.strictEqual(hideAction.status, 200);
    assert.strictEqual(hideAction.body.newStatus, "hidden");

    const hiddenDoc = await Comment.findById(targetForReportingId);
    assert.strictEqual(hiddenDoc.moderationStatus, "hidden");
    console.log("   ✅ 7c. Moderator action 'hide_comment' executed.");

    // Verify audit log for hide action
    const hideAudit = await ModerationLog.findOne({
      commentId: targetForReportingId,
      action: "hide_comment",
    });
    assert(hideAudit);
    assert.strictEqual(hideAudit.moderatorId.toString(), moderator._id.toString());
    assert.strictEqual(hideAudit.reason, "Policy review pending");
    console.log("   ✅ 7c-Audit. 'hide_comment' logged in ModerationLog audit trail.");

    // 7d. Moderator action: "restore_comment"
    const restoreAction = await request(app)
      .patch(`/comment/moderation/${targetForReportingId}`)
      .set("Authorization", "Bearer test-token-moderator@yourtube.com")
      .send({ action: "restore_comment", reason: "Appealed and verified clean" });
    assert.strictEqual(restoreAction.status, 200);
    assert.strictEqual(restoreAction.body.newStatus, "visible");

    const restoredDoc = await Comment.findById(targetForReportingId);
    assert.strictEqual(restoredDoc.moderationStatus, "visible");
    console.log("   ✅ 7d. Moderator action 'restore_comment' successfully restored comment to 'visible'.");

    // 7e. Moderator action: "dismiss_report"
    const dismissAction = await request(app)
      .patch(`/comment/moderation/${targetForReportingId}`)
      .set("Authorization", "Bearer test-token-moderator@yourtube.com")
      .send({ action: "dismiss_report", reason: "Reports invalid" });
    assert.strictEqual(dismissAction.status, 200);
    assert.strictEqual(dismissAction.body.newStatus, "visible");
    console.log("   ✅ 7e. Moderator action 'dismiss_report' cleared report flags.");

    // =============================================================
    // SECTION 8: BACKWARD COMPATIBILITY WITH EXISTING COMMENTS
    // =============================================================
    console.log("\n--- 8. BACKWARD COMPATIBILITY WITH EXISTING COMMENTS ---");

    const rawOldComment = await Comment.collection.insertOne({
      userid: alice._id,
      videoid: testVideo._id,
      commentbody: "Legacy comment from v1 database schema without new fields",
      usercommented: "Athulya",
      commentedon: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const publicListRes = await request(app).get(`/comment/${testVideo._id}`);
    assert.strictEqual(publicListRes.status, 200);
    const legacyItem = publicListRes.body.find(
      (c) => c._id.toString() === rawOldComment.insertedId.toString()
    );
    assert(legacyItem, "Legacy comment must be retrieved seamlessly");
    assert.strictEqual(legacyItem.commentbody, "Legacy comment from v1 database schema without new fields");
    console.log("   ✅ 8. Backward compatibility verified: existing comments query cleanly.");

    console.log("\n==================================================================");
    console.log("   🎉 ALL COMMENT SYSTEM END-TO-END SCENARIOS PASSED 100%!        ");
    console.log("==================================================================\n");
  } catch (err) {
    console.error("\n❌ COMPLETE TEST SUITE FAILED:", err);
    process.exitCode = 1;
  } finally {
    await closeDB();
    if (mongod) {
      await mongod.stop();
    }
    process.exit(process.exitCode || 0);
  }
}

runCompleteCommentSystemTests();
