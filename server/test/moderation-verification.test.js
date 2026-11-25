import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import request from "supertest";
import assert from "assert";

process.env.NODE_ENV = "test";
process.env.TRANSLATION_PROVIDER = "google";

import { app } from "../index.js";
import { connectDB, closeDB } from "../config/db.js";
import User from "../Modals/Auth.js";
import Video from "../Modals/video.js";
import Comment from "../Modals/comment.js";

async function runModerationStrictVerification() {
  console.log("==================================================================");
  console.log("   AUTOMATIC CONTENT MODERATION STRICT VERIFICATION SUITE         ");
  console.log("==================================================================\n");

  let mongod;
  let testUser;
  let testVideo;

  try {
    mongod = await MongoMemoryServer.create();
    const uri = mongod.getUri();
    process.env.DB_URL = uri;
    await connectDB(uri);

    testUser = await User.create({
      email: "tester@example.com",
      name: "Test User",
      channelname: "Test Channel",
      role: "user",
    });

    testVideo = await Video.create({
      videotitle: "Moderation Verification Video",
      filename: "mod_test.mp4",
      filepath: "uploads/mod_test.mp4",
      filetype: "video/mp4",
      filesize: "10MB",
      videochanel: "Test Channel",
      uploader: testUser._id,
    });

    console.log("✅ In-memory database initialized for moderation verification.\n");

    const testScenarios = [
      {
        scenarioId: 1,
        category: "1. English Abusive Word",
        text: "You are a total bitch and idiot",
        expectedBlocked: true,
        expectedFlags: ["abusive_language"],
      },
      {
        scenarioId: 2,
        category: "2. Malayalam Abusive Word (Native Script)",
        text: "പോടാ മൈരേ",
        expectedBlocked: true,
        expectedFlags: ["abusive_language"],
      },
      {
        scenarioId: 3,
        category: "3. Hindi Abusive Word (Devanagari Script)",
        text: "तू बड़ा चूतिया है",
        expectedBlocked: true,
        expectedFlags: ["abusive_language"],
      },
      {
        scenarioId: 4,
        category: "4. Obfuscated Abusive Word (Punctuation & Leet)",
        text: "f.u.c.k this creator and @$$hole video",
        expectedBlocked: true,
        expectedFlags: ["abusive_language"],
      },
      {
        scenarioId: 5,
        category: "5. Duplicate Spam Comment (Identical within 5 min)",
        isDuplicateTest: true,
        text: "This is a great tutorial, very informative!",
        expectedBlocked: true,
        expectedFlags: ["duplicate_spam"],
      },
      {
        scenarioId: 6,
        category: "6. Promotional Spam & Phishing Links",
        text: "Earn free crypto now! Contact on whatsapp for guaranteed profit: https://scam.example.com and https://fake.com",
        expectedBlocked: true,
        expectedFlags: ["promotional_spam", "excessive_links"],
      },
      {
        scenarioId: 7,
        category: "7. Excessive Repeated Special Characters",
        text: "Look at this video!!!!!!!!!!??????????**********",
        expectedBlocked: true,
        expectedFlags: ["excessive_symbols"],
      },
      {
        scenarioId: 8,
        category: "8a. Legitimate Malayalam Comment",
        text: "നല്ല വീഡിയോ! വളരെ നന്ദി. ❤️",
        expectedBlocked: false,
      },
      {
        scenarioId: 8,
        category: "8b. Legitimate Hindi Comment",
        text: "बहुत ही सुंदर और जानकारीपूर्ण वीडियो! धन्यवाद।",
        expectedBlocked: false,
      },
      {
        scenarioId: 8,
        category: "8c. Legitimate Tamil Comment",
        text: "மிகவும் அருமையான வீடியோ! வாழ்த்துக்கள்.",
        expectedBlocked: false,
      },
      {
        scenarioId: 8,
        category: "8d. Legitimate English Comment with Normal Punctuation",
        text: "Great explanation! Really loved the clear breakdown. Can't wait for part 2!! 😊👍",
        expectedBlocked: false,
      },
    ];

    const results = [];

    for (const sc of testScenarios) {
      console.log(`------------------------------------------------------------------`);
      console.log(`👉 Scenario ${sc.category}`);
      console.log(`   Input: "${sc.text}"`);

      // Special handling for duplicate spam: post it once legitimately first
      if (sc.isDuplicateTest) {
        const firstPost = await request(app)
          .post("/comment/postcomment")
          .set("Authorization", "Bearer test-token-tester@example.com")
          .send({ videoid: testVideo._id, commentbody: sc.text });
        assert.strictEqual(firstPost.status, 200, "First post must succeed to establish duplicate baseline");
      }

      // Record total comments before test
      const countBefore = await Comment.countDocuments({ videoid: testVideo._id });

      // Execute comment post request
      const res = await request(app)
        .post("/comment/postcomment")
        .set("Authorization", "Bearer test-token-tester@example.com")
        .send({ videoid: testVideo._id, commentbody: sc.text });

      // Check whether comment was actually saved in MongoDB
      const countAfter = await Comment.countDocuments({ videoid: testVideo._id });
      const wasSavedInDb = countAfter > countBefore;

      // Check whether it appears in the public comment list
      const publicList = await request(app).get(`/comment/${testVideo._id}`);
      let appearsInPublic = false;

      if (sc.isDuplicateTest) {
        // For duplicate test, exactly 1 copy exists from initial post; duplicate attempt must NOT add a 2nd copy
        const matchingCopies = Array.isArray(publicList.body)
          ? publicList.body.filter((c) => c.commentbody === sc.text)
          : [];
        appearsInPublic = matchingCopies.length > 1; // true only if the duplicate attempt was published!
      } else {
        appearsInPublic = Array.isArray(publicList.body) && publicList.body.some(
          (c) => c.commentbody === sc.text
        );
      }

      const returnedFlags = res.body?.flags || res.body?.data?.moderationFlags || [];
      const moderationStatus = res.body?.data?.moderationStatus || "blocked/rejected";

      console.log(`   • HTTP Status: ${res.status}`);
      console.log(`   • Saved in MongoDB: ${wasSavedInDb}`);
      console.log(`   • Appears in Public Comment Section: ${appearsInPublic}`);
      console.log(`   • Recorded Flags: [${returnedFlags.join(", ")}]`);
      console.log(`   • Status: ${moderationStatus}`);

      if (sc.expectedBlocked) {
        // Assertions for blocked content:
        assert.strictEqual(res.status, 400, "Violations must be rejected with HTTP 400");
        assert.strictEqual(wasSavedInDb, false, "Blocked comments must NEVER be saved in MongoDB");
        assert.strictEqual(appearsInPublic, false, "Blocked comments must NEVER appear in public comment list");
        assert(
          returnedFlags.length > 0,
          "Rejection must return descriptive moderation flags"
        );
        console.log(`   ✅ BLOCKED BEFORE PUBLICATION: Verified clean rejection!`);
      } else {
        // Assertions for legitimate content:
        assert.strictEqual(res.status, 200, "Legitimate comments must be accepted with HTTP 200");
        assert.strictEqual(wasSavedInDb, true, "Legitimate comments MUST be saved in MongoDB");
        assert.strictEqual(appearsInPublic, true, "Legitimate comments MUST appear in public comment list");
        console.log(`   ✅ APPROVED & PUBLISHED: Verified successful acceptance!`);
      }

      results.push({
        category: sc.category,
        input: sc.text,
        httpStatus: res.status,
        savedInDb: wasSavedInDb,
        appearsInPublic,
        flags: returnedFlags.join(", ") || "none",
        behavior: sc.expectedBlocked ? "Automatically Blocked" : "Approved & Published",
        testResult: "PASS",
      });
      console.log();
    }

    console.log("==================================================================");
    console.log("   🎉 ALL MODERATION VERIFICATION SCENARIOS PASSED 100%!          ");
    console.log("==================================================================\n");

    console.table(results, ["category", "httpStatus", "savedInDb", "appearsInPublic", "flags", "behavior", "testResult"]);
  } catch (err) {
    console.error("\n❌ MODERATION TEST FAILED:", err);
    process.exitCode = 1;
  } finally {
    await closeDB();
    if (mongod) {
      await mongod.stop();
    }
    process.exit(process.exitCode || 0);
  }
}

runModerationStrictVerification();
