import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import request from "supertest";
import assert from "assert";

process.env.NODE_ENV = "test";
process.env.PORT = "5099";

import { app } from "../index.js";
import { connectDB, closeDB } from "../config/db.js";
import User from "../Modals/Auth.js";
import Video from "../Modals/video.js";
import { PLANS, getEffectivePlan, isAdFreePlan } from "../config/plans.js";
import { AD_INVENTORY, AD_CONFIG, selectAdForVideo } from "../config/ads.js";

async function runAdControlTests() {
  console.log("===============================================================");
  console.log(" YOURTUBE ADVERTISEMENT & SUBSCRIPTION PLAN CONTROL TEST SUITE");
  console.log("===============================================================\n");

  let mongod;
  let freeUser;
  let bronzeUser;
  let silverUser;
  let goldUser;
  let expiredSilverUser;
  let shortVideo;
  let longVideo;

  try {
    // 0. Setup In-Memory Mongo
    console.log("👉 [1/10] Setting up In-Memory MongoDB & Users...");
    mongod = await MongoMemoryServer.create();
    const uri = mongod.getUri();
    process.env.DB_URL = uri;
    await connectDB(uri);

    freeUser = await User.create({
      email: "free.user@example.com",
      name: "Free Tier Tester",
      plan: "free",
    });

    bronzeUser = await User.create({
      email: "bronze.user@example.com",
      name: "Bronze Tier Tester",
      plan: "bronze",
      planStartedAt: new Date(),
      planExpiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    });

    silverUser = await User.create({
      email: "silver.user@example.com",
      name: "Silver Tier Tester",
      plan: "silver",
      planStartedAt: new Date(),
      planExpiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    });

    goldUser = await User.create({
      email: "gold.user@example.com",
      name: "Gold Tier Tester",
      plan: "gold",
      planStartedAt: new Date(),
      planExpiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    });

    expiredSilverUser = await User.create({
      email: "expired.silver@example.com",
      name: "Expired Silver Tester",
      plan: "silver",
      planStartedAt: new Date(Date.now() - 60 * 24 * 60 * 60 * 1000),
      planExpiresAt: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000), // expired 5 days ago
    });

    shortVideo = await Video.create({
      videotitle: "Quick Coding Tip (1 min)",
      filename: "quick-tip.mp4",
      filepath: "uploads/quick-tip.mp4",
      filetype: "video/mp4",
      filesize: "3.50MB",
      duration: 60,
      uploader: freeUser._id,
      videochanel: "DevTips",
      isPremium: false,
    });

    longVideo = await Video.create({
      videotitle: "Full Web Architecture Deep Dive (10 mins)",
      filename: "full-masterclass.mp4",
      filepath: "uploads/full-masterclass.mp4",
      filetype: "video/mp4",
      filesize: "45.00MB",
      duration: 600,
      uploader: goldUser._id,
      videochanel: "ArchitectureHub",
      isPremium: false,
    });

    console.log("   ✅ Users and test videos initialized in memory.\n");

    // -------------------------------------------------------------
    // TEST 1: Plan Catalog Integrity Check
    // -------------------------------------------------------------
    console.log("👉 [2/10] Verifying Plan Catalog Ad-Free Configurations...");
    assert.strictEqual(PLANS.free.adFree, false, "Free plan must NOT be ad-free");
    assert.strictEqual(PLANS.free.priceINR, 0, "Free plan price must be ₹0");

    assert.strictEqual(PLANS.bronze.adFree, false, "Bronze plan must NOT be ad-free");
    assert.strictEqual(PLANS.bronze.priceINR, 10, "Bronze plan price must be ₹10");

    assert.strictEqual(PLANS.silver.adFree, true, "Silver plan MUST be ad-free");
    assert.strictEqual(PLANS.silver.priceINR, 50, "Silver plan price must be ₹50");

    assert.strictEqual(PLANS.gold.adFree, true, "Gold plan MUST be ad-free");
    assert.strictEqual(PLANS.gold.priceINR, 100, "Gold plan price must be ₹100");

    assert.strictEqual(isAdFreePlan("free"), false);
    assert.strictEqual(isAdFreePlan("bronze"), false);
    assert.strictEqual(isAdFreePlan("silver"), true);
    assert.strictEqual(isAdFreePlan("gold"), true);
    console.log("   ✅ Plan catalog integrity confirmed: Ad-free strictly reserved for Silver & Gold.\n");

    // -------------------------------------------------------------
    // TEST 2: Unauthenticated / Guest User -> Receives Ads
    // -------------------------------------------------------------
    console.log("👉 [3/10] Testing Unauthenticated / Guest User...");
    const guestRes = await request(app)
      .get(`/video/${shortVideo._id}/ad-decision`);

    assert.strictEqual(guestRes.status, 200);
    assert.strictEqual(guestRes.body.success, true);
    assert.strictEqual(guestRes.body.plan, "free");
    assert.strictEqual(guestRes.body.adFree, false);
    assert.strictEqual(guestRes.body.shouldShowAds, true);
    assert(guestRes.body.preRoll, "Guest must receive pre-roll ad");
    assert.strictEqual(guestRes.body.preRoll.skipOffset, 5);
    console.log("   ✅ Guest users are served advertisements with 5s skip offset.\n");

    // -------------------------------------------------------------
    // TEST 3: Free Plan User -> Receives Ads
    // -------------------------------------------------------------
    console.log("👉 [4/10] Testing Free Plan User (₹0)...");
    const freeRes = await request(app)
      .get(`/video/${shortVideo._id}/ad-decision`)
      .set("Authorization", `Bearer test-token-${freeUser.email}`);

    assert.strictEqual(freeRes.status, 200);
    assert.strictEqual(freeRes.body.success, true);
    assert.strictEqual(freeRes.body.plan, "free");
    assert.strictEqual(freeRes.body.adFree, false);
    assert.strictEqual(freeRes.body.shouldShowAds, true);
    assert(freeRes.body.preRoll, "Free user must receive pre-roll ad");
    console.log("   ✅ Free tier users are served advertisements.\n");

    // -------------------------------------------------------------
    // TEST 4: Bronze Plan User -> Receives Ads (Bronze is not ad-free)
    // -------------------------------------------------------------
    console.log("👉 [5/10] Testing Bronze Plan User (₹10, standard ads)...");
    const bronzeRes = await request(app)
      .get(`/video/${shortVideo._id}/ad-decision`)
      .set("Authorization", `Bearer test-token-${bronzeUser.email}`);

    assert.strictEqual(bronzeRes.status, 200);
    assert.strictEqual(bronzeRes.body.success, true);
    assert.strictEqual(bronzeRes.body.plan, "bronze");
    assert.strictEqual(bronzeRes.body.adFree, false);
    assert.strictEqual(bronzeRes.body.shouldShowAds, true);
    assert(bronzeRes.body.preRoll, "Bronze user must receive pre-roll ad");
    console.log("   ✅ Bronze tier users (₹10) are correctly served advertisements.\n");

    // -------------------------------------------------------------
    // TEST 5: Silver Plan User -> 100% Ad-Free (Zero Ads)
    // -------------------------------------------------------------
    console.log("👉 [6/10] Testing Silver Plan User (₹50, 100% Ad-Free)...");
    const silverRes = await request(app)
      .get(`/video/${shortVideo._id}/ad-decision`)
      .set("Authorization", `Bearer test-token-${silverUser.email}`);

    assert.strictEqual(silverRes.status, 200);
    assert.strictEqual(silverRes.body.success, true);
    assert.strictEqual(silverRes.body.plan, "silver");
    assert.strictEqual(silverRes.body.adFree, true);
    assert.strictEqual(silverRes.body.shouldShowAds, false);
    assert.strictEqual(silverRes.body.preRoll, undefined);
    assert.strictEqual(silverRes.body.midRoll, undefined);
    console.log("   ✅ Silver tier users (₹50) get 100% Ad-Free playback (Zero ads).\n");

    // -------------------------------------------------------------
    // TEST 6: Gold Plan User -> 100% Ad-Free (Zero Ads)
    // -------------------------------------------------------------
    console.log("👉 [7/10] Testing Gold Plan User (₹100, 100% Ad-Free)...");
    const goldRes = await request(app)
      .get(`/video/${longVideo._id}/ad-decision`)
      .set("Authorization", `Bearer test-token-${goldUser.email}`);

    assert.strictEqual(goldRes.status, 200);
    assert.strictEqual(goldRes.body.success, true);
    assert.strictEqual(goldRes.body.plan, "gold");
    assert.strictEqual(goldRes.body.adFree, true);
    assert.strictEqual(goldRes.body.shouldShowAds, false);
    assert.strictEqual(goldRes.body.preRoll, undefined);
    assert.strictEqual(goldRes.body.midRoll, undefined);
    console.log("   ✅ Gold tier users (₹100) get 100% Ad-Free playback even on long videos.\n");

    // -------------------------------------------------------------
    // TEST 7: Expired Silver Plan User -> Reverts to Free & Receives Ads
    // -------------------------------------------------------------
    console.log("👉 [8/10] Testing Expired Subscription User (Reverts to Free)...");
    // Verify getEffectivePlan utility
    assert.strictEqual(getEffectivePlan(expiredSilverUser), "free");

    const expiredRes = await request(app)
      .get(`/video/${shortVideo._id}/ad-decision`)
      .set("Authorization", `Bearer test-token-${expiredSilverUser.email}`);

    assert.strictEqual(expiredRes.status, 200);
    assert.strictEqual(expiredRes.body.success, true);
    assert.strictEqual(expiredRes.body.plan, "free");
    assert.strictEqual(expiredRes.body.adFree, false);
    assert.strictEqual(expiredRes.body.shouldShowAds, true);
    assert(expiredRes.body.preRoll, "Expired user must receive pre-roll ad");
    console.log("   ✅ Expired Silver subscriptions revert to free tier and resume showing ads.\n");

    // -------------------------------------------------------------
    // TEST 8: Mid-Roll Placement (Short Video vs Long Video)
    // -------------------------------------------------------------
    console.log("👉 [9/10] Testing Mid-Roll Ad Placement Logic...");
    // Short video (60s < 180s minimum):
    const shortAdRes = await request(app)
      .get(`/video/${shortVideo._id}/ad-decision`)
      .set("Authorization", `Bearer test-token-${freeUser.email}`);
    assert.strictEqual(shortAdRes.body.midRoll, null, "Short video should have NO mid-roll");

    // Long video (600s >= 180s minimum):
    const longAdRes = await request(app)
      .get(`/video/${longVideo._id}/ad-decision`)
      .set("Authorization", `Bearer test-token-${freeUser.email}`);
    assert(longAdRes.body.midRoll, "Long video (>=180s) must have mid-roll ad for ad-supported tier");
    assert.strictEqual(longAdRes.body.midRoll.type, "mid-roll");
    assert.strictEqual(longAdRes.body.config.minVideoDurationForMidRoll, 180);
    assert.strictEqual(longAdRes.body.config.midRollTriggerPercent, 50);
    console.log("   ✅ Mid-roll ads correctly scheduled only for videos >= 180s at 50% mark.\n");

    // -------------------------------------------------------------
    // TEST 9: Dynamic Plan Upgrade & Downgrade
    // -------------------------------------------------------------
    console.log("👉 [10/10] Testing Dynamic Upgrade & Ad Impression Telemetry...");
    // Upgrade bronzeUser to Silver
    bronzeUser.plan = "silver";
    bronzeUser.planStartedAt = new Date();
    bronzeUser.planExpiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
    await bronzeUser.save();

    const upgradedRes = await request(app)
      .get(`/video/${shortVideo._id}/ad-decision`)
      .set("Authorization", `Bearer test-token-${bronzeUser.email}`);

    assert.strictEqual(upgradedRes.body.plan, "silver");
    assert.strictEqual(upgradedRes.body.adFree, true);
    assert.strictEqual(upgradedRes.body.shouldShowAds, false);
    console.log("   ✅ Instant plan upgrade dynamically switches user to 100% Ad-Free.");

    // Test Ad Impression Telemetry
    const impRes = await request(app)
      .post(`/video/${shortVideo._id}/ad-impression`)
      .send({
        adId: "ad-yourtube-premium-01",
        event: "start",
        type: "pre-roll",
      });
    assert.strictEqual(impRes.status, 200);
    assert.strictEqual(impRes.body.success, true);
    console.log("   ✅ Ad impression telemetry recorded successfully.\n");

    console.log("===============================================================");
    console.log(" 🎉 ALL 10 ADVERTISEMENT & SUBSCRIPTION TESTS PASSED!");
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

runAdControlTests();
