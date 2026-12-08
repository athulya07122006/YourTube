import mongoose from "mongoose";
import User from "../Modals/Auth.js";
import video from "../Modals/video.js";
import { getEffectivePlan, isAdFreePlan, PLANS } from "../config/plans.js";
import { AD_CONFIG, selectAdForVideo, AD_INVENTORY } from "../config/ads.js";

/**
 * GET /video/:id/ad-eligibility
 * (or GET /ads/decision/:id)
 *
 * Authoritative backend check to determine if advertisements must be played.
 * Strictly verifies the user's active plan in MongoDB. Never trusts client state.
 *
 * Rules:
 * - Silver & Gold (Active) -> shouldShowAds: false (100% Ad-Free)
 * - Free & Bronze -> shouldShowAds: true (Ads displayed)
 * - Unauthenticated -> shouldShowAds: true (Default Free policy)
 * - Expired Silver / Gold -> shouldShowAds: true (Reverts to Free policy)
 */
export const getAdDecision = async (req, res) => {
  try {
    const { id } = req.params;
    let targetVideo = null;

    if (id && !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: "Invalid video ID format." });
    }

    if (id) {
      targetVideo = await video.findOne({ _id: id, status: { $ne: "deleting" } });
      if (!targetVideo) {
        return res.status(404).json({ message: "Video not found." });
      }
    }

    // 1. Fetch fresh user record from database if authenticated
    let effectivePlan = "free";
    let isExpired = false;
    let dbUser = null;

    if (req.user?._id) {
      dbUser = await User.findById(req.user._id);
      if (dbUser) {
        effectivePlan = getEffectivePlan(dbUser);
        if (
          dbUser.plan &&
          ["silver", "gold"].includes(dbUser.plan.toLowerCase()) &&
          dbUser.planExpiresAt &&
          new Date(dbUser.planExpiresAt) < new Date()
        ) {
          isExpired = true;
        }
      }
    }

    // 2. Determine ad-free eligibility from single source of truth (server/config/plans.js)
    const adFree = isAdFreePlan(effectivePlan);
    const shouldShowAds = !adFree;

    // 3. If ad-free, return immediately without any ad payload
    if (!shouldShowAds) {
      return res.status(200).json({
        success: true,
        shouldShowAds: false,
        adFree: true,
        plan: effectivePlan,
        isExpired: false,
        message: `User is on an active ad-free plan (${PLANS[effectivePlan]?.name || effectivePlan}). 100% Ad-Free viewing active.`,
      });
    }

    // 4. Non-ad-free user (Free, Bronze, Guest, or Expired) -> Return structured ad payload
    const preRollAd = selectAdForVideo(id, "pre-roll");
    const videoDuration =
      (req.query?.duration ? parseFloat(req.query.duration) : 0) ||
      targetVideo?.duration ||
      0;
    const midRollAd =
      videoDuration >= AD_CONFIG.minVideoDurationForMidRoll
        ? selectAdForVideo(id, "mid-roll")
        : null;

    return res.status(200).json({
      success: true,
      shouldShowAds: true,
      adFree: false,
      plan: effectivePlan,
      isExpired,
      message: isExpired
        ? "Subscription has expired. Advertisements enabled according to default Free policy."
        : `Advertisements enabled for plan: ${PLANS[effectivePlan]?.name || effectivePlan}.`,
      preRoll: preRollAd,
      midRoll: midRollAd,
      config: {
        skipOffsetSeconds: AD_CONFIG.skipOffsetSeconds,
        minVideoDurationForMidRoll: AD_CONFIG.minVideoDurationForMidRoll,
        midRollTriggerPercent: AD_CONFIG.midRollTriggerPercent,
      },
    });
  } catch (error) {
    console.error("getAdDecision error:", error);
    return res.status(500).json({ message: "Failed to determine advertisement eligibility." });
  }
};

/**
 * POST /video/:id/ad-impression
 * Records telemetry and playback milestones for analytics/verification.
 */
export const recordAdImpression = async (req, res) => {
  try {
    const { id } = req.params;
    const { adId, event, currentTime } = req.body;

    // Valid milestones: 'start', 'skip', 'complete', 'midroll_start', 'midroll_complete'
    console.log(
      `[Ad Telemetry] Video: ${id} | Ad: ${adId} | Event: ${event} | User: ${
        req.user?._id || "Guest"
      } | Time: ${currentTime || 0}s`
    );

    return res.status(200).json({
      success: true,
      recordedAt: new Date().toISOString(),
    });
  } catch (error) {
    console.error("recordAdImpression error:", error);
    return res.status(500).json({ message: "Failed to record ad impression." });
  }
};
