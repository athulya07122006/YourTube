import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import request from "supertest";
import assert from "assert";

process.env.NODE_ENV = "test";
process.env.PORT = "5098";

import { app } from "../index.js";
import { connectDB, closeDB } from "../config/db.js";
import User from "../Modals/Auth.js";
import Video from "../Modals/video.js";
import Comment from "../Modals/comment.js";
import CommentReport from "../Modals/commentReport.js";
import ChannelSubscription from "../Modals/channelSubscription.js";
import ModerationLog from "../Modals/moderationLog.js";
import { TEST_DEVICE_ID, trustDeviceForUser, requestWithDevice } from "./fixtures/trustedDeviceFixture.js";

const trustedReq = (a) => requestWithDevice(a, TEST_DEVICE_ID);

async function runSubscriptionAndModerationTests() {
  console.log("===============================================================");
  console.log(" YOURTUBE SUBSCRIBE, REPORTED COMMENTS & CREATOR DASHBOARD TEST");
  console.log("===============================================================\n");

  let mongod;
  let accountA; // Creator
  let accountB; // Subscriber / Commenter
  let accountC; // Reporter
  let videoA;   // Video uploaded by Creator Account A

  try {
    // 0. Setup In-Memory Mongo
    console.log("👉 [1/7] Setting up In-Memory MongoDB & Test Accounts...");
    mongod = await MongoMemoryServer.create();
    const uri = mongod.getUri();
    process.env.DB_URL = uri;
    await connectDB(uri);
    await ChannelSubscription.init();
    await CommentReport.init();

    // Account A: Creator / Video Owner
    accountA = await User.create({
      email: "creator.a@example.com",
      name: "Creator Alice",
      channelname: "AliceTech",
      role: "user",
    });

    // Account B: Viewer / Subscriber
    accountB = await User.create({
      email: "viewer.b@example.com",
      name: "Viewer Bob",
      channelname: "BobPlays",
      role: "user",
    });

    // Account C: Another Viewer / Reporter
    accountC = await User.create({
      email: "viewer.c@example.com",
      name: "Viewer Charlie",
      channelname: "CharlieBytes",
      role: "user",
    });

    await trustDeviceForUser(accountA._id);
    await trustDeviceForUser(accountB._id);
    await trustDeviceForUser(accountC._id);

    // Account A uploads a video
    videoA = await Video.create({
      videotitle: "TypeScript Masterclass 2026",
      filename: "ts-masterclass.mp4",
      filepath: "uploads/ts-masterclass.mp4",
      filetype: "video/mp4",
      filesize: "25.00MB",
      uploader: accountA._id,
      videochanel: "AliceTech",
      isPremium: false,
      duration: 300,
    });

    console.log("   ✅ Accounts and video initialized successfully.\n");

    // -------------------------------------------------------------
    // TEST 1: SUBSCRIBE WORKFLOW
    // -------------------------------------------------------------
    console.log("👉 [2/7] TEST 1: SUBSCRIBE WORKFLOW...");
    // 1. Initial check: Account A subscriber count should be 0
    const initialStatusRes = await trustedReq(app)
      .get(`/subscription/status/${accountA._id}`)
      .set("Authorization", `Bearer test-token-${accountB.email}`);

    assert.strictEqual(initialStatusRes.status, 200);
    assert.strictEqual(initialStatusRes.body.isSubscribed, false);
    assert.strictEqual(initialStatusRes.body.subscriberCount, 0);

    // 2. Prevent self-subscription: Account A cannot subscribe to Account A
    const selfSubRes = await trustedReq(app)
      .post(`/subscription/${accountA._id}`)
      .set("Authorization", `Bearer test-token-${accountA.email}`);
    assert.strictEqual(selfSubRes.status, 400);
    assert.strictEqual(selfSubRes.body.message, "You cannot subscribe to your own channel.");
    console.log("   ✅ Self-subscription properly rejected with 400.");

    // 3. Unauthenticated subscription rejected
    const unauthSub = await trustedReq(app).post(`/subscription/${accountA._id}`);
    assert.strictEqual(unauthSub.status, 401);
    console.log("   ✅ Unauthenticated subscription properly rejected with 401.");

    // 4. Account B subscribes to Account A
    const subRes = await trustedReq(app)
      .post(`/subscription/${accountA._id}`)
      .set("Authorization", `Bearer test-token-${accountB.email}`);

    assert.strictEqual(subRes.status, 200);
    assert.strictEqual(subRes.body.success, true);
    assert.strictEqual(subRes.body.isSubscribed, true);
    assert.strictEqual(subRes.body.subscriberCount, 1);

    // Verify status endpoint reflects Subscribed = true
    const checkSubRes = await trustedReq(app)
      .get(`/subscription/status/${accountA._id}`)
      .set("Authorization", `Bearer test-token-${accountB.email}`);

    assert.strictEqual(checkSubRes.body.isSubscribed, true);
    assert.strictEqual(checkSubRes.body.subscriberCount, 1);

    // Duplicate subscription check: Calling subscribe again should not create duplicate record
    const duplicateSubRes = await trustedReq(app)
      .post(`/subscription/${accountA._id}`)
      .set("Authorization", `Bearer test-token-${accountB.email}`);
    assert.strictEqual(duplicateSubRes.body.subscriberCount, 1, "Count must remain 1 without duplicate");

    // 5. Account A checks their Creator Subscribers section
    const creatorSubsRes = await trustedReq(app)
      .get("/subscription/creator/subscribers")
      .set("Authorization", `Bearer test-token-${accountA.email}`);

    assert.strictEqual(creatorSubsRes.status, 200);
    assert.strictEqual(creatorSubsRes.body.success, true);
    assert.strictEqual(creatorSubsRes.body.totalSubscribers, 1);
    assert.strictEqual(creatorSubsRes.body.subscribers.length, 1);
    assert.strictEqual(creatorSubsRes.body.subscribers[0].subscriber._id, accountB._id.toString());
    assert.strictEqual(creatorSubsRes.body.subscribers[0].subscriber.channelname, "BobPlays");
    assert(creatorSubsRes.body.subscribers[0].subscribedAt, "Timestamp must exist");
    assert.strictEqual(creatorSubsRes.body.subscribers[0].subscriber.email, undefined, "Email must not be leaked");
    console.log("   ✅ Account B successfully subscribed; Account A subscriber list accurately shows Account B.\n");

    // -------------------------------------------------------------
    // TEST 2: UNSUBSCRIBE WORKFLOW
    // -------------------------------------------------------------
    console.log("👉 [3/7] TEST 2: UNSUBSCRIBE WORKFLOW...");
    // Account B unsubscribes from Account A
    const unsubRes = await trustedReq(app)
      .delete(`/subscription/${accountA._id}`)
      .set("Authorization", `Bearer test-token-${accountB.email}`);

    assert.strictEqual(unsubRes.status, 200);
    assert.strictEqual(unsubRes.body.success, true);
    assert.strictEqual(unsubRes.body.isSubscribed, false);
    assert.strictEqual(unsubRes.body.subscriberCount, 0);

    // Verify status endpoint reflects isSubscribed = false
    const afterUnsubStatus = await trustedReq(app)
      .get(`/subscription/status/${accountA._id}`)
      .set("Authorization", `Bearer test-token-${accountB.email}`);
    assert.strictEqual(afterUnsubStatus.body.isSubscribed, false);
    assert.strictEqual(afterUnsubStatus.body.subscriberCount, 0);

    // Verify Account B has disappeared from Account A's subscriber list
    const creatorSubsAfterUnsub = await trustedReq(app)
      .get("/subscription/creator/subscribers")
      .set("Authorization", `Bearer test-token-${accountA.email}`);
    assert.strictEqual(creatorSubsAfterUnsub.body.totalSubscribers, 0);
    assert.strictEqual(creatorSubsAfterUnsub.body.subscribers.length, 0);
    console.log("   ✅ Unsubscribed cleanly; subscriber count decreased and subscriber list is empty.\n");

    // -------------------------------------------------------------
    // TEST 3: REPORT COMMENT WORKFLOW
    // -------------------------------------------------------------
    console.log("👉 [4/7] TEST 3: REPORT COMMENT WORKFLOW...");
    // 1. Account B posts a comment on Account A's video
    const postCommentRes = await trustedReq(app)
      .post("/comment/postcomment")
      .set("Authorization", `Bearer test-token-${accountB.email}`)
      .send({
        videoid: videoA._id,
        commentbody: "This is an offensive message violating guidelines.",
      });

    assert.strictEqual(postCommentRes.status, 200);
    const comment1 = postCommentRes.body.data;
    assert(comment1._id, "Comment must be created");

    // 2. Account C reports the comment with exact reason and description
    const reportRes = await trustedReq(app)
      .post(`/comment/${comment1._id}/report`)
      .set("Authorization", `Bearer test-token-${accountC.email}`)
      .send({
        reason: "abusive_language",
        details: "This comment contains abusive and offensive remarks.",
      });

    assert.strictEqual(reportRes.status, 200);
    assert.strictEqual(reportRes.body.success, true);
    assert(reportRes.body.reportId, "Report record created");

    // 3. Duplicate report check: Account C cannot report the same comment again
    const dupReportRes = await trustedReq(app)
      .post(`/comment/${comment1._id}/report`)
      .set("Authorization", `Bearer test-token-${accountC.email}`)
      .send({
        reason: "abusive_language",
      });
    assert.strictEqual(dupReportRes.status, 400);
    assert.strictEqual(dupReportRes.body.message, "You have already reported this comment.");
    console.log("   ✅ Duplicate reports by same user correctly prevented.");

    // 4. Account A (Video Owner) opens Creator Studio -> Reported Comments
    const creatorReportsRes = await trustedReq(app)
      .get("/comment/creator/reported-comments")
      .set("Authorization", `Bearer test-token-${accountA.email}`);

    assert.strictEqual(creatorReportsRes.status, 200);
    assert.strictEqual(creatorReportsRes.body.success, true);
    assert.strictEqual(creatorReportsRes.body.totalReports, 1);

    const reportItem = creatorReportsRes.body.reports[0];
    assert.strictEqual(reportItem.commentText, "This is an offensive message violating guidelines.");
    assert.strictEqual(reportItem.commentAuthor.name, "BobPlays");
    assert.strictEqual(reportItem.reporter.name, "CharlieBytes");
    assert.strictEqual(reportItem.reason, "abusive_language");
    assert.strictEqual(reportItem.details, "This comment contains abusive and offensive remarks.");
    assert.strictEqual(reportItem.videoTitle, "TypeScript Masterclass 2026");
    assert.strictEqual(reportItem.status, "pending");
    assert(reportItem.createdAt, "Report timestamp exists");
    console.log("   ✅ Reported comment visible in Account A's Creator Studio with all required fields.\n");

    // -------------------------------------------------------------
    // TEST 4: DELETE REPORTED COMMENT WORKFLOW
    // -------------------------------------------------------------
    console.log("👉 [5/7] TEST 4: DELETE REPORTED COMMENT...");
    // Account A reviews report and deletes comment
    const deleteActionRes = await trustedReq(app)
      .post(`/comment/creator/reports/${reportItem._id}/action`)
      .set("Authorization", `Bearer test-token-${accountA.email}`)
      .send({
        action: "delete_comment",
        reason: "Confirmed abusive content.",
      });

    assert.strictEqual(deleteActionRes.status, 200);
    assert.strictEqual(deleteActionRes.body.status, "resolved");
    assert.strictEqual(deleteActionRes.body.actionTaken, "deleted_comment");

    // Verify comment is removed from the public comment section
    const publicCommentsRes = await trustedReq(app).get(`/comment/${videoA._id}`);
    const commentsList = Array.isArray(publicCommentsRes.body)
      ? publicCommentsRes.body
      : publicCommentsRes.body.data || [];
    const activeCommentIds = commentsList.map((c) => c._id.toString());
    assert(
      !activeCommentIds.includes(comment1._id.toString()),
      "Comment must no longer appear in video comment section"
    );

    // Verify report status in Creator Studio is now resolved
    const updatedReports = await trustedReq(app)
      .get("/comment/creator/reported-comments?status=resolved")
      .set("Authorization", `Bearer test-token-${accountA.email}`);

    assert.strictEqual(updatedReports.body.reports.length, 1);
    assert.strictEqual(updatedReports.body.reports[0].status, "resolved");

    // Verify ModerationLog entry exists for audit
    const modLog = await ModerationLog.findOne({ commentId: comment1._id });
    assert(modLog, "Moderation audit log must be recorded");
    assert.strictEqual(modLog.action, "remove_comment");
    assert.strictEqual(modLog.moderatorId.toString(), accountA._id.toString());
    console.log("   ✅ Comment deleted from public view, report marked resolved, audit trail recorded.\n");

    // -------------------------------------------------------------
    // TEST 5: DISMISS REPORT WORKFLOW
    // -------------------------------------------------------------
    console.log("👉 [6/7] TEST 5: DISMISS REPORT...");
    // 1. Account B posts another comment
    const secondCommentRes = await trustedReq(app)
      .post("/comment/postcomment")
      .set("Authorization", `Bearer test-token-${accountB.email}`)
      .send({
        videoid: videoA._id,
        commentbody: "Great tutorial, very clear!",
      });
    const comment2 = secondCommentRes.body.data;

    // 2. Account C falsely reports comment2 as spam
    const falseReport = await trustedReq(app)
      .post(`/comment/${comment2._id}/report`)
      .set("Authorization", `Bearer test-token-${accountC.email}`)
      .send({
        reason: "spam_misleading",
        details: "False alarm test report",
      });
    assert.strictEqual(falseReport.status, 200);

    // 3. Account A dismisses the report
    const dismissRes = await trustedReq(app)
      .post(`/comment/creator/reports/${falseReport.body.reportId}/action`)
      .set("Authorization", `Bearer test-token-${accountA.email}`)
      .send({
        action: "dismiss_report",
        reason: "Legitimate praise, not spam.",
      });

    assert.strictEqual(dismissRes.status, 200);
    assert.strictEqual(dismissRes.body.status, "dismissed");

    // 4. Verify comment REMAINS visible in the public comment section
    const publicCommentsAfterDismiss = await trustedReq(app).get(`/comment/${videoA._id}`);
    const commentsRemainingList = Array.isArray(publicCommentsAfterDismiss.body)
      ? publicCommentsAfterDismiss.body
      : publicCommentsAfterDismiss.body.data || [];
    const commentsRemaining = commentsRemainingList.map((c) => c._id.toString());
    assert(
      commentsRemaining.includes(comment2._id.toString()),
      "Comment must remain visible when report is dismissed"
    );

    // 5. Verify report status is dismissed in Creator Studio
    const dismissedReports = await trustedReq(app)
      .get("/comment/creator/reported-comments?status=dismissed")
      .set("Authorization", `Bearer test-token-${accountA.email}`);
    assert.strictEqual(dismissedReports.body.reports.length, 1);
    assert.strictEqual(dismissedReports.body.reports[0].status, "dismissed");
    console.log("   ✅ Report dismissed cleanly; comment remains visible and status is dismissed.\n");

    // -------------------------------------------------------------
    // TEST 6: AUTHORIZATION CHECKS
    // -------------------------------------------------------------
    console.log("👉 [7/7] TEST 6: AUTHORIZATION & PERMISSION ENFORCEMENT...");
    // 1. Account B cannot access Account A's reported comments
    const unauthReportsRes = await trustedReq(app)
      .get("/comment/creator/reported-comments")
      .set("Authorization", `Bearer test-token-${accountB.email}`);
    assert.strictEqual(
      unauthReportsRes.body.reports.length,
      0,
      "Account B has no uploaded videos and must receive 0 reports"
    );

    // 2. Account B cannot moderate or delete Account A's reports
    const unauthorizedAction = await trustedReq(app)
      .post(`/comment/creator/reports/${falseReport.body.reportId}/action`)
      .set("Authorization", `Bearer test-token-${accountB.email}`)
      .send({ action: "delete_comment" });
    assert.strictEqual(
      unauthorizedAction.status,
      403,
      "Unauthorized user must receive 403 Forbidden when trying to action another creator's report"
    );
    console.log("   ✅ Cross-creator report moderation blocked with 403 Forbidden.");

    // 3. Account C cannot view Account A's subscriber list
    const accountCSubs = await trustedReq(app)
      .get("/subscription/creator/subscribers")
      .set("Authorization", `Bearer test-token-${accountC.email}`);
    assert.strictEqual(
      accountCSubs.body.subscribers.length,
      0,
      "Account C only sees their own subscribers, not Account A's"
    );
    console.log("   ✅ Subscriber list strictly scoped to channel owner.");

    // 4. Unauthorized user cannot delete comment on video they don't own
    const unauthorizedDirectDelete = await trustedReq(app)
      .delete(`/comment/${comment2._id}`)
      .set("Authorization", `Bearer test-token-${accountC.email}`);
    assert.strictEqual(
      unauthorizedDirectDelete.status,
      403,
      "Users cannot delete comments belonging to videos/authors they do not own"
    );
    console.log("   ✅ Unauthorized comment deletion blocked with 403 Forbidden.\n");

    console.log("===============================================================");
    console.log(" 🎉 ALL 6 E2E SUITE TEST SCENARIOS COMPLETED & PASSED!");
    console.log("===============================================================\n");

    await closeDB();
    if (mongod) await mongod.stop();
    process.exit(0);
  } catch (err) {
    console.error("❌ Test failed with error:", err);
    if (mongod) await mongod.stop();
    process.exit(1);
  }
}

runSubscriptionAndModerationTests();
