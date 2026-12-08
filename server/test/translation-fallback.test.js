import { MongoMemoryServer } from "mongodb-memory-server";
import request from "supertest";
import assert from "assert";

process.env.NODE_ENV = "test";
process.env.TRANSLATION_PROVIDER = "google";

import { app } from "../index.js";
import { connectDB, closeDB } from "../config/db.js";
import User from "../Modals/Auth.js";
import Video from "../Modals/video.js";
import Comment from "../Modals/comment.js";
import {
  detectLanguageInfo,
  getTranslationProvider,
  splitTextIntoUtf8Chunks,
  isUnofficialGoogleCircuitOpen,
  resetUnofficialGoogleCircuit,
  setUnofficialGoogleCircuitBlockedUntilForTesting,
} from "../services/translationService.js";

const originalFetch = global.fetch;

const createJsonResponse = (status, body, contentType = "application/json") => ({
  ok: status >= 200 && status < 300,
  status,
  headers: {
    get: (header) => (header.toLowerCase() === "content-type" ? contentType : null),
  },
  text: async () => (typeof body === "string" ? body : JSON.stringify(body)),
});

async function runTranslationFallbackTests() {
  console.log("==================================================================");
  console.log("   TRANSLATION FALLBACK, SECURITY & TIMEOUT TEST SUITE            ");
  console.log("==================================================================\n");

  let mongod;
  let testUser;
  let testVideo;

  try {
    mongod = await MongoMemoryServer.create();
    const uri = mongod.getUri();
    await connectDB(uri);

    testUser = await User.create({
      email: "translator@example.com",
      name: "Translator",
      channelname: "Translator Channel",
    });

    testVideo = await Video.create({
      videotitle: "Translation Test Video",
      filename: "trans-test.mp4",
      filepath: "uploads/trans-test.mp4",
      filetype: "video/mp4",
      filesize: "1MB",
      videochanel: "Translator Channel",
      uploader: testUser._id,
    });

    // ------------------------------------------------------------------
    // 1. Official Google Cloud Translation API v2 success
    // ------------------------------------------------------------------
    console.log("👉 [1/7] Testing official Google Cloud Translation API v2 success...");
    process.env.TRANSLATION_PROVIDER = "google";
    process.env.TRANSLATION_FALLBACK_PROVIDER = "mymemory";
    process.env.GOOGLE_TRANSLATE_API_KEY = "AIzaTestSecretKey123";

    let calledUrls = [];
    global.fetch = async (url) => {
      calledUrls.push(String(url));
      if (String(url).includes("translation.googleapis.com/language/translate/v2")) {
        return createJsonResponse(200, {
          data: {
            translations: [
              {
                translatedText: "Great explanation!",
                detectedSourceLanguage: "ml",
              },
            ],
          },
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    };

    const c1 = await Comment.create({
      userid: testUser._id,
      videoid: testVideo._id,
      commentbody: "വളരെ നല്ല വിശദീകരണം",
      usercommented: "User 1",
      originalLanguage: "ml",
    });

    const resCloud = await request(app)
      .post(`/comment/${c1._id}/translate`)
      .send({ targetLang: "en" });

    assert.strictEqual(resCloud.status, 200);
    assert.strictEqual(resCloud.body.translatedText, "Great explanation!");
    assert.strictEqual(resCloud.body.provider, "google-cloud");
    assert.strictEqual(resCloud.body.fromCache, false);
    assert(calledUrls[0].includes("translation.googleapis.com/language/translate/v2"));
    console.log("   ✅ Official Cloud API v2 used first and succeeded.");

    // ------------------------------------------------------------------
    // 2. Translation caching preserves DB cache and skips upstream fetch
    // ------------------------------------------------------------------
    console.log("👉 [2/7] Testing MongoDB translation caching...");
    let fetchCountOnCacheHit = 0;
    global.fetch = async () => {
      fetchCountOnCacheHit += 1;
      throw new Error("Should not hit upstream on cached translation");
    };

    const resCached = await request(app)
      .post(`/comment/${c1._id}/translate`)
      .send({ targetLang: "en" });

    assert.strictEqual(resCached.status, 200);
    assert.strictEqual(resCached.body.fromCache, true);
    assert.strictEqual(resCached.body.translatedText, "Great explanation!");
    assert.strictEqual(fetchCountOnCacheHit, 0);
    console.log("   ✅ Cached translation returned with zero upstream HTTP calls.");

    // ------------------------------------------------------------------
    // 3. Google 429 / 403 / HTML failure -> MyMemory fallback success
    // ------------------------------------------------------------------
    console.log("👉 [3/7] Testing Google 429/HTML block falling back to MyMemory...");
    delete process.env.GOOGLE_TRANSLATE_API_KEY;
    process.env.MYMEMORY_EMAIL = "ops@example.com";

    const c2 = await Comment.create({
      userid: testUser._id,
      videoid: testVideo._id,
      commentbody: "This video was super helpful",
      usercommented: "User 2",
      originalLanguage: "en",
    });

    const seenTargets = [];
    global.fetch = async (url) => {
      const urlStr = String(url);
      seenTargets.push(urlStr);
      if (urlStr.includes("translate.googleapis.com/translate_a/single")) {
        return createJsonResponse(
          429,
          "<html><title>429 Too Many Requests</title><body>CAPTCHA</body></html>",
          "text/html; charset=utf-8"
        );
      }
      if (urlStr.includes("api.mymemory.translated.net/get")) {
        assert(urlStr.includes("de=ops%40example.com"), "MYMEMORY_EMAIL should be sent as de parameter");
        return createJsonResponse(200, {
          responseStatus: 200,
          responseData: {
            translatedText: "यह वीडियो बहुत मददगार था",
          },
        });
      }
      throw new Error(`Unexpected URL: ${urlStr}`);
    };

    const resFallback = await request(app)
      .post(`/comment/${c2._id}/translate`)
      .send({ targetLang: "hi" });

    assert.strictEqual(resFallback.status, 200);
    assert.strictEqual(resFallback.body.translatedText, "यह वीडियो बहुत मददगार था");
    assert.strictEqual(resFallback.body.provider, "mymemory");
    assert(seenTargets.some((u) => u.includes("translate_a/single")));
    assert(seenTargets.some((u) => u.includes("api.mymemory.translated.net/get")));
    console.log("   ✅ MyMemory fallback succeeded after Google 429/HTML failure.");

    // Also test Google HTTP 200 HTML CAPTCHA page -> MyMemory fallback
    resetUnofficialGoogleCircuit();
    const c2b = await Comment.create({
      userid: testUser._id,
      videoid: testVideo._id,
      commentbody: "Amazing tutorial",
      usercommented: "User 2b",
      originalLanguage: "en",
    });

    global.fetch = async (url) => {
      const urlStr = String(url);
      if (urlStr.includes("translate_a/single")) {
        return createJsonResponse(200, "<!DOCTYPE html><html><body>Sorry!</body></html>", "text/html");
      }
      if (urlStr.includes("api.mymemory.translated.net/get")) {
        return createJsonResponse(200, {
          responseStatus: 200,
          responseData: { translatedText: "अद्भुत ट्यूटोरियल" },
        });
      }
      throw new Error(`Unexpected URL: ${urlStr}`);
    };

    const resHtmlFallback = await request(app)
      .post(`/comment/${c2b._id}/translate`)
      .send({ targetLang: "hi" });
    assert.strictEqual(resHtmlFallback.status, 200);
    assert.strictEqual(resHtmlFallback.body.provider, "mymemory");
    console.log("   ✅ HTTP 200 HTML CAPTCHA payload cleanly bypassed via fallback.");

    // ------------------------------------------------------------------
    // 4. Both providers unavailable -> sanitized error (no secrets/HTML exposed)
    // ------------------------------------------------------------------
    console.log("👉 [4/11] Testing both providers failing without leaking secrets/HTML...");
    resetUnofficialGoogleCircuit();
    process.env.GOOGLE_TRANSLATE_API_KEY = "SUPER_SECRET_KEY_MUST_NOT_LEAK";
    const c3 = await Comment.create({
      userid: testUser._id,
      videoid: testVideo._id,
      commentbody: "Testing total outage",
      usercommented: "User 3",
      originalLanguage: "en",
    });

    global.fetch = async (url) => {
      if (String(url).includes("googleapis.com")) {
        return createJsonResponse(403, "<html>Forbidden SUPER_SECRET_KEY_MUST_NOT_LEAK</html>", "text/html");
      }
      return createJsonResponse(503, "Service Unavailable", "text/plain");
    };

    const resBothFail = await request(app)
      .post(`/comment/${c3._id}/translate`)
      .send({ targetLang: "es" });

    assert(resBothFail.status === 502 || resBothFail.status === 503 || resBothFail.status === 429);
    const bodyText = JSON.stringify(resBothFail.body);
    assert(!bodyText.includes("SUPER_SECRET_KEY_MUST_NOT_LEAK"), "Secret must never leak in API response");
    assert(!bodyText.includes("<html"), "Upstream HTML must never leak in API response");
    assert(!bodyText.includes("details"), "Raw upstream details must not be exposed");
    console.log("   ✅ Both providers failed with sanitized error & zero leaked secrets.");

    // ------------------------------------------------------------------
    // 5. Timeout handling
    // ------------------------------------------------------------------
    console.log("👉 [5/11] Testing upstream request timeout handling...");
    resetUnofficialGoogleCircuit();
    delete process.env.GOOGLE_TRANSLATE_API_KEY;
    process.env.TRANSLATION_TIMEOUT_MS = "500";
    process.env.TRANSLATION_FALLBACK_PROVIDER = "none";

    const c4 = await Comment.create({
      userid: testUser._id,
      videoid: testVideo._id,
      commentbody: "Timeout test comment",
      usercommented: "User 4",
      originalLanguage: "en",
    });

    global.fetch = (_url, opts) =>
      new Promise((_resolve, reject) => {
        if (opts?.signal) {
          opts.signal.addEventListener("abort", () => {
            const err = new Error("The operation was aborted");
            err.name = "AbortError";
            reject(err);
          });
        }
      });

    const resTimeout = await request(app)
      .post(`/comment/${c4._id}/translate`)
      .send({ targetLang: "fr" });

    assert.strictEqual(resTimeout.status, 504);
    assert.strictEqual(resTimeout.body.code, "TRANSLATION_TIMEOUT");
    console.log("   ✅ Timeout aborted cleanly and returned HTTP 504.");

    // ------------------------------------------------------------------
    // 6. Uncertain Latin language detection -> uses sl=auto on Google
    // ------------------------------------------------------------------
    console.log("👉 [6/11] Testing uncertain source language uses sl=auto...");
    resetUnofficialGoogleCircuit();
    process.env.TRANSLATION_FALLBACK_PROVIDER = "mymemory";
    process.env.TRANSLATION_TIMEOUT_MS = "5000";

    const ambiguousLatin = detectLanguageInfo("Ciao amico bellissimo!");
    assert.strictEqual(ambiguousLatin.confident, false, "Italian should not be falsely confident as 'en'");

    const mlInfo = detectLanguageInfo("നമസ്കാരം സുഹൃത്തേ");
    assert.strictEqual(mlInfo.code, "ml");
    assert.strictEqual(mlInfo.confident, true);

    const c5 = await Comment.create({
      userid: testUser._id,
      videoid: testVideo._id,
      commentbody: "Ciao amico bellissimo!",
      usercommented: "User 5",
      originalLanguage: "en", // low-confidence schema default
    });

    let capturedGoogleUrl = "";
    global.fetch = async (url) => {
      capturedGoogleUrl = String(url);
      return createJsonResponse(200, [[["Hello my beautiful friend!", "Ciao amico bellissimo!", null, null, 1]], null, "it"]);
    };

    const resAuto = await request(app)
      .post(`/comment/${c5._id}/translate`)
      .send({ targetLang: "en" });

    assert.strictEqual(resAuto.status, 200);
    assert(capturedGoogleUrl.includes("sl=auto"), `Expected sl=auto for uncertain Latin text, got ${capturedGoogleUrl}`);
    assert.strictEqual(resAuto.body.originalLanguage, "it");
    console.log("   ✅ Uncertain Latin text used sl=auto and detected 'it'.");

    // ------------------------------------------------------------------
    // 7. Never allow mock provider in production
    // ------------------------------------------------------------------
    console.log("👉 [7/7] Verifying mock provider is blocked in production...");
    process.env.NODE_ENV = "production";
    process.env.TRANSLATION_PROVIDER = "mock";
    const prodMockProvider = getTranslationProvider();
    let prodBlocked = false;
    try {
      await prodMockProvider.translate("hello", "es", "en");
    } catch (err) {
      prodBlocked = Boolean(err.isConfigError);
    }
    assert.strictEqual(prodBlocked, true, "Mock provider must throw config error in production");
    console.log("   ✅ Mock provider blocked cleanly when NODE_ENV=production.");

    // ------------------------------------------------------------------
    // 8. UTF-8 byte-safe MyMemory chunking (Malayalam, Hindi, Tamil, Emoji & unbroken tokens)
    // ------------------------------------------------------------------
    console.log("👉 [8/11] Testing UTF-8 byte chunking (<=450 bytes) across Indic scripts, emojis & long tokens...");
    process.env.NODE_ENV = "test";
    process.env.TRANSLATION_PROVIDER = "google";
    resetUnofficialGoogleCircuit();

    const mlLong = Array(70).fill("മലയാളം").join(" ");
    const hiLong = Array(70).fill("हिन्दी").join(" ");
    const taLong = Array(70).fill("தமிழ்").join(" ");
    const emojiMix = Array(140).fill("🔥🚀🎬").join(""); // continuous unbroken emoji token (>1600 UTF-8 bytes)
    const unbrokenLatin = "x".repeat(950);

    for (const sample of [mlLong, hiLong, taLong, emojiMix, unbrokenLatin]) {
      const chunks = splitTextIntoUtf8Chunks(sample, 450);
      assert(chunks.length >= 2, "Long input must split into multiple chunks");
      for (const ch of chunks) {
        const bytes = Buffer.byteLength(ch, "utf8");
        assert(bytes > 0 && bytes <= 450, `Chunk byte length ${bytes} exceeded 450 bytes`);
        // Verify no broken UTF-16 surrogate halves
        assert.strictEqual(Buffer.from(ch, "utf8").toString("utf8"), ch, "Chunk corrupted Unicode code point");
      }
    }

    // End-to-end MyMemory fallback on long Malayalam + emoji comment
    const cLongMl = await Comment.create({
      userid: testUser._id,
      videoid: testVideo._id,
      commentbody: `${Array(30).fill("മലയാളം").join(" ")} 🔥🚀`,
      usercommented: "Long ML User",
      originalLanguage: "ml",
    });

    const myMemoryChunkSizes = [];
    global.fetch = async (url) => {
      const u = String(url);
      if (u.includes("translate_a/single")) {
        return createJsonResponse(429, "Rate limited", "text/plain");
      }
      if (u.includes("api.mymemory.translated.net/get")) {
        const parsed = new URL(u);
        const qParam = parsed.searchParams.get("q") || "";
        myMemoryChunkSizes.push(Buffer.byteLength(qParam, "utf8"));
        assert(Buffer.byteLength(qParam, "utf8") <= 450, "Each MyMemory chunk query must stay <= 450 UTF-8 bytes");
        return createJsonResponse(200, {
          responseStatus: 200,
          responseData: { translatedText: "Malayalam part" },
        });
      }
      throw new Error(`Unexpected URL: ${u}`);
    };

    const resLongMl = await request(app)
      .post(`/comment/${cLongMl._id}/translate`)
      .send({ targetLang: "en" });
    assert.strictEqual(resLongMl.status, 200);
    assert(myMemoryChunkSizes.length >= 2, "Long Malayalam comment should split across >=2 MyMemory requests");
    console.log("   ✅ Long Malayalam/Hindi/Tamil/Emoji & unbroken tokens chunked cleanly <=450 UTF-8 bytes.");

    // ------------------------------------------------------------------
    // 9. Prevent caching untranslated passthrough when source detection is uncertain
    // ------------------------------------------------------------------
    console.log("👉 [9/11] Testing prevention of caching uncertain auto->target passthrough...");
    const cUncertain = await Comment.create({
      userid: testUser._id,
      videoid: testVideo._id,
      commentbody: "Ciao amici miei bellissimi",
      usercommented: "Italian User",
      originalLanguage: "en",
    });

    global.fetch = async (url) => {
      if (String(url).includes("translate_a/single")) {
        return createJsonResponse(429, "Blocked", "text/plain");
      }
      throw new Error("MyMemory should NOT even be called for uncertain auto->en passthrough");
    };

    const resUncertain = await request(app)
      .post(`/comment/${cUncertain._id}/translate`)
      .send({ targetLang: "en" });
    assert.strictEqual(resUncertain.status, 503);
    assert.strictEqual(resUncertain.body.code, "TRANSLATION_RETRYABLE");

    const dbUncertainAfter = await Comment.findById(cUncertain._id);
    assert.strictEqual(
      dbUncertainAfter.translations.has("en"),
      false,
      "Uncertain untranslated text MUST NOT be cached in MongoDB"
    );
    console.log("   ✅ Uncertain passthrough returned retryable 503 and did not poison MongoDB cache.");

    // ------------------------------------------------------------------
    // 10. Circuit breaker activation & expiry (15-min cooldown)
    // ------------------------------------------------------------------
    console.log("👉 [10/11] Testing 15-minute unofficial Google circuit breaker activation & expiry...");
    assert.strictEqual(isUnofficialGoogleCircuitOpen(), true, "Circuit breaker should be active after 429");

    let gtxCallsDuringCooldown = 0;
    let myMemoryCallsDuringCooldown = 0;
    global.fetch = async (url) => {
      const u = String(url);
      if (u.includes("translate_a/single")) {
        gtxCallsDuringCooldown += 1;
        return createJsonResponse(200, [[["Should not run"]]], "application/json");
      }
      if (u.includes("api.mymemory.translated.net/get")) {
        myMemoryCallsDuringCooldown += 1;
        return createJsonResponse(200, {
          responseStatus: 200,
          responseData: { translatedText: "नमस्ते दुनिया" },
        });
      }
      throw new Error(`Unexpected URL: ${u}`);
    };

    const cCooldown = await Comment.create({
      userid: testUser._id,
      videoid: testVideo._id,
      commentbody: "Hello world during cooldown",
      usercommented: "Cooldown User",
      originalLanguage: "en",
    });

    const resCooldown = await request(app)
      .post(`/comment/${cCooldown._id}/translate`)
      .send({ targetLang: "hi" });
    assert.strictEqual(resCooldown.status, 200);
    assert.strictEqual(gtxCallsDuringCooldown, 0, "Circuit breaker must bypass unofficial Google completely during cooldown");
    assert.strictEqual(myMemoryCallsDuringCooldown, 1);
    assert.strictEqual(resCooldown.body.provider, "mymemory");

    // Simulate expiry of 15-minute window
    setUnofficialGoogleCircuitBlockedUntilForTesting(Date.now() - 1000);
    assert.strictEqual(isUnofficialGoogleCircuitOpen(), false, "Circuit breaker must close once 15-min window expires");

    const cAfterExpiry = await Comment.create({
      userid: testUser._id,
      videoid: testVideo._id,
      commentbody: "Hello after expiry",
      usercommented: "Recovery User",
      originalLanguage: "en",
    });

    let gtxCalledAfterExpiry = false;
    global.fetch = async (url) => {
      if (String(url).includes("translate_a/single")) {
        gtxCalledAfterExpiry = true;
        return createJsonResponse(200, [[["Hola después de expirar", "Hello after expiry", null, null, 1]], null, "en"]);
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const resAfterExpiry = await request(app)
      .post(`/comment/${cAfterExpiry._id}/translate`)
      .send({ targetLang: "es" });
    assert.strictEqual(resAfterExpiry.status, 200);
    assert.strictEqual(gtxCalledAfterExpiry, true);
    assert.strictEqual(resAfterExpiry.body.provider, "google");
    console.log("   ✅ Circuit breaker bypassed GTX during cooldown and resumed cleanly after expiry.");

    // ------------------------------------------------------------------
    // 11. Comment-content redaction in server logs
    // ------------------------------------------------------------------
    console.log("👉 [11/11] Testing comment content and ?q= redaction in logs...");
    resetUnofficialGoogleCircuit();
    const capturedLogs = [];
    const origWarn = console.warn;
    const origError = console.error;
    console.warn = (...args) => capturedLogs.push(args.map(String).join(" "));
    console.error = (...args) => capturedLogs.push(args.map(String).join(" "));

    try {
      const sensitiveText = "CONFIDENTIAL_USER_COMMENT_SECRET_XYZ";
      const cRedact = await Comment.create({
        userid: testUser._id,
        videoid: testVideo._id,
        commentbody: sensitiveText,
        usercommented: "Privacy User",
        originalLanguage: "en",
      });

      global.fetch = async (url) => {
        if (String(url).includes("translate_a/single")) {
          throw new Error(`request to https://translate.googleapis.com/translate_a/single?client=gtx&q=${sensitiveText} failed`);
        }
        return createJsonResponse(400, {
          responseStatus: 400,
          responseDetails: `Echoed invalid query: ${sensitiveText}`,
        });
      };

      const resRedact = await request(app)
        .post(`/comment/${cRedact._id}/translate`)
        .send({ targetLang: "fr" });

      assert(resRedact.status >= 500 || resRedact.status === 502);
      const joinedLogs = capturedLogs.join("\n");
      const responseJson = JSON.stringify(resRedact.body);
      assert(!joinedLogs.includes(sensitiveText), `Comment content leaked into server logs: ${joinedLogs}`);
      assert(!responseJson.includes(sensitiveText), "Comment content must not leak in HTTP response");
    } finally {
      console.warn = origWarn;
      console.error = origError;
    }
    console.log("   ✅ User comment text and ?q= params redacted cleanly from server logs & responses.");

    console.log("\n==================================================================");
    console.log("   🎉 ALL TRANSLATION FALLBACK & SECURITY TESTS PASSED!          ");
    console.log("==================================================================\n");
  } catch (err) {
    console.error("\n❌ TRANSLATION TEST SUITE FAILED:", err);
    process.exitCode = 1;
  } finally {
    global.fetch = originalFetch;
    process.env.NODE_ENV = "test";
    process.env.TRANSLATION_PROVIDER = "google";
    delete process.env.TRANSLATION_FALLBACK_PROVIDER;
    delete process.env.GOOGLE_TRANSLATE_API_KEY;
    delete process.env.MYMEMORY_EMAIL;
    delete process.env.TRANSLATION_TIMEOUT_MS;
    await closeDB();
    if (mongod) {
      await mongod.stop();
    }
    process.exit(process.exitCode || 0);
  }
}

runTranslationFallbackTests();
