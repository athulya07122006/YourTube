import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import request from "supertest";
import assert from "assert";

process.env.NODE_ENV = "test";
process.env.TRANSLATION_PROVIDER = "google";
delete process.env.GOOGLE_TRANSLATE_API_KEY;

import { app } from "../index.js";
import { connectDB, closeDB } from "../config/db.js";
import User from "../Modals/Auth.js";
import Video from "../Modals/video.js";
import Comment from "../Modals/comment.js";
import { GoogleTranslateProvider, getTranslationProvider } from "../services/translationService.js";

async function runTranslationVerificationTests() {
  console.log("==================================================================");
  console.log("   GENUINE MULTILINGUAL TRANSLATION VERIFICATION SUITE            ");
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
      email: "viewer@example.com",
      name: "Commenter",
      channelname: "Commenter Channel",
      role: "user",
    });

    testVideo = await Video.create({
      videotitle: "Multilingual Demo Video",
      filename: "demo.mp4",
      filepath: "uploads/demo.mp4",
      filetype: "video/mp4",
      filesize: "5MB",
      videochanel: "Demo Channel",
      uploader: testUser._id,
    });

    console.log("✅ In-memory database initialized for translation verification.\n");

    const provider = new GoogleTranslateProvider();

    // -------------------------------------------------------------
    // PART 1: Direct Provider Testing for Required Language Pairs
    // -------------------------------------------------------------
    console.log("--- PART 1: Testing Required Translation Pairs with Google Engine ---\n");

    const testPairs = [
      {
        name: "1. Malayalam → English",
        text: "നല്ലത്",
        from: "ml",
        to: "en",
        expectedKeywords: ["good", "nice", "fine"],
      },
      {
        name: "2. English → Malayalam",
        text: "Excellent",
        from: "en",
        to: "ml",
        expectedKeywords: ["മികച്ചത്", "അത്യുത്തമം", "നല്ലത്"],
      },
      {
        name: "3. English → Hindi",
        text: "Thank you very much",
        from: "en",
        to: "hi",
        expectedKeywords: ["धन्यवाद", "बहुत-बहुत धन्यवाद", "शुक्रिया"],
      },
      {
        name: "4. Hindi → English",
        text: "नमस्ते, आप कैसे हैं?",
        from: "hi",
        to: "en",
        expectedKeywords: ["hello", "how are you"],
      },
      {
        name: "5. Tamil → English",
        text: "வணக்கம்",
        from: "ta",
        to: "en",
        expectedKeywords: ["hello", "greetings"],
      },
      {
        name: "6. English → Tamil",
        text: "Good morning",
        from: "en",
        to: "ta",
        expectedKeywords: ["காலை வணக்கம்"],
      },
      {
        name: "7. Telugu → English (Bonus)",
        text: "చాలా బాగుంది",
        from: "te",
        to: "en",
        expectedKeywords: ["very good", "nice"],
      },
    ];

    for (const pair of testPairs) {
      console.log(`👉 Testing: ${pair.name}`);
      console.log(`   Input (${pair.from}): "${pair.text}"`);

      const result = await provider.translate(pair.text, pair.to, pair.from);

      console.log(`   Output (${pair.to}): "${result.translatedText}" [Provider: ${result.provider}]`);

      // 1. Verify text is not empty and not raw bracket placeholder
      assert(result.translatedText && result.translatedText.trim().length > 0, "Translated text must not be empty");
      assert(!result.translatedText.startsWith(`[`), `Must not return dummy bracket label like '[English] ${pair.text}'`);

      // 2. Verify meaningful translation match
      const lowerOutput = result.translatedText.toLowerCase();
      const matched = pair.expectedKeywords.some((kw) =>
        lowerOutput.includes(kw.toLowerCase())
      );
      assert(
        matched,
        `Expected translation to contain one of [${pair.expectedKeywords.join(", ")}], but received "${result.translatedText}"`
      );

      console.log(`   ✅ Correct, genuine translation verified!\n`);
    }

    // -------------------------------------------------------------
    // PART 2: End-to-End API Route & MongoDB Lifecycle
    // -------------------------------------------------------------
    console.log("--- PART 2: Testing API Endpoint /comment/:id/translate & MongoDB Lifecycle ---\n");

    // Create a real comment in Malayalam
    const malayalamComment = await Comment.create({
      userid: testUser._id,
      videoid: testVideo._id,
      commentbody: "നല്ലത്",
      usercommented: "Malayali User",
      originalLanguage: "ml",
    });

    console.log(`👉 [Step 1] Requesting translation via API: POST /comment/${malayalamComment._id}/translate (targetLang: en)...`);
    const apiRes1 = await request(app)
      .post(`/comment/${malayalamComment._id}/translate`)
      .send({ targetLang: "en" });

    assert.strictEqual(apiRes1.status, 200, "API must return HTTP 200");
    assert.strictEqual(apiRes1.body.success, true);
    assert.strictEqual(apiRes1.body.fromCache, false, "First translation must not be from cache");
    assert.strictEqual(apiRes1.body.targetLang, "en");
    assert.strictEqual(apiRes1.body.originalLanguage, "ml");

    const translatedText1 = apiRes1.body.translatedText;
    console.log(`   Response translatedText: "${translatedText1}" (fromCache: ${apiRes1.body.fromCache})`);
    assert(translatedText1.toLowerCase().includes("good"), "Must be translated to 'good'");
    assert(!translatedText1.startsWith("[English]"), "Must not be a dummy mock prefix");
    console.log("   ✅ First API translation call succeeded with genuine translated text.");

    // Verify MongoDB state: original comment must NEVER be overwritten!
    console.log(`👉 [Step 2] Verifying MongoDB preservation of original comment...`);
    const dbCommentAfterTrans1 = await Comment.findById(malayalamComment._id);
    assert.strictEqual(
      dbCommentAfterTrans1.commentbody,
      "നല്ലത്",
      "Original commentbody in MongoDB MUST NOT be overwritten!"
    );
    assert(
      dbCommentAfterTrans1.translations && dbCommentAfterTrans1.translations.has("en"),
      "Document should store cached translation under target language key"
    );
    assert.strictEqual(
      dbCommentAfterTrans1.translations.get("en").text,
      translatedText1,
      "Cached text in MongoDB must match returned translation"
    );
    console.log("   ✅ MongoDB verified: original commentbody 'നല്ലത്' is untouched and preserved!");

    // Verify Caching on second call
    console.log(`👉 [Step 3] Requesting same translation again (should hit cache)...`);
    const apiRes2 = await request(app)
      .post(`/comment/${malayalamComment._id}/translate`)
      .send({ targetLang: "en" });

    assert.strictEqual(apiRes2.status, 200);
    assert.strictEqual(apiRes2.body.fromCache, true, "Second call must be served from cache");
    assert.strictEqual(apiRes2.body.translatedText, translatedText1);
    console.log("   ✅ Cache hit verified: returned identical translation with fromCache: true.");

    // -------------------------------------------------------------
    // PART 3: Stale Mock Cache Invalidation
    // -------------------------------------------------------------
    console.log("\n--- PART 3: Testing Stale Mock Cache Invalidation ---\n");

    // Create a comment that has an old mock cached entry "[English] നല്ലത്"
    const staleMockComment = await Comment.create({
      userid: testUser._id,
      videoid: testVideo._id,
      commentbody: "നല്ലത്",
      usercommented: "Old User",
      originalLanguage: "ml",
      translations: {
        en: {
          text: "[English] നല്ലത്",
          provider: "mock",
          translatedAt: new Date(Date.now() - 100000),
        },
      },
    });

    console.log(`👉 Testing comment with old mock cache: "[English] നല്ലത്"...`);
    const staleFixRes = await request(app)
      .post(`/comment/${staleMockComment._id}/translate`)
      .send({ targetLang: "en" });

    assert.strictEqual(staleFixRes.status, 200);
    console.log(`   Result after invalidation: "${staleFixRes.body.translatedText}" (fromCache: ${staleFixRes.body.fromCache})`);
    assert(
      !staleFixRes.body.translatedText.startsWith("[English]"),
      "Stale mock cache must be bypassed when real provider is active"
    );
    assert(staleFixRes.body.translatedText.toLowerCase().includes("good"));
    console.log("   ✅ Stale mock cache successfully bypassed and refreshed with real translation!");

    console.log("\n==================================================================");
    console.log("   🎉 ALL TRANSLATION VERIFICATION TESTS PASSED SUCCESSFULLY!     ");
    console.log("==================================================================\n");
  } catch (err) {
    console.error("\n❌ TEST SUITE FAILED:", err);
    process.exitCode = 1;
  } finally {
    await closeDB();
    if (mongod) {
      await mongod.stop();
    }
    process.exit(process.exitCode || 0);
  }
}

runTranslationVerificationTests();
