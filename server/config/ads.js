/**
 * ADVERTISEMENT CONFIGURATION & INVENTORY SERVICE
 *
 * Rules:
 * - Ad-Free Plans: Silver (₹50) and Gold (₹100) -> NO ADS
 * - Ad-Supported Plans: Free (₹0) and Bronze (₹10) -> SHOW ADS
 * - Unauthenticated / Guest Users -> SHOW ADS (defaults to Free policy)
 * - Expired Subscriptions -> Revert to Free policy -> SHOW ADS
 *
 * Ad Display Policy:
 * - Pre-roll: Shown before the main video begins.
 * - Skip Offset: User can skip after 5 seconds of viewing.
 * - Mid-roll: Optional mid-roll for videos >= 180 seconds (3 mins), triggered at 50% mark.
 * - No Repeat Interruptions: Once pre-roll or mid-roll plays for a video session, it will not repeat on seeking.
 */

export const AD_CONFIG = {
  skipOffsetSeconds: 5,
  minVideoDurationForMidRoll: 180, // 3 minutes
  midRollTriggerPercent: 50,
  defaultAdVideoUrl: "uploads/yourtube-ad-sample.mp4",
};

/**
 * Built-in Ad Campaign Inventory
 * Can be augmented or replaced with third-party VAST / Google IMA endpoints.
 */
export const AD_INVENTORY = [
  {
    id: "ad_promo_adfree_01",
    title: "Experience 100% Ad-Free Video Streaming on YourTube",
    advertiser: "YourTube Premium",
    sponsorBadge: "Sponsored • YourTube",
    videoUrl: "uploads/yourtube-ad-sample.mp4",
    duration: 15, // seconds
    skipOffset: 5,
    clickThroughUrl: "/premium",
    ctaText: "Upgrade to Ad-Free",
    description: "Tired of ads? Upgrade to Silver (₹50) or Gold (₹100) for complete ad-free streaming and 25 daily downloads.",
    type: "pre-roll",
    active: true,
  },
  {
    id: "ad_promo_midroll_01",
    title: "Upgrade to Gold VIP: Unlimited Watch Time & 25 Daily Downloads",
    advertiser: "YourTube VIP",
    sponsorBadge: "Sponsored • VIP Upgrade",
    videoUrl: "uploads/yourtube-ad-sample.mp4",
    duration: 12,
    skipOffset: 5,
    clickThroughUrl: "/premium",
    ctaText: "Get VIP Gold",
    description: "Support creators and enjoy uninterrupted 100% ad-free playback on YourTube.",
    type: "mid-roll",
    active: true,
  },
];

/**
 * Provider Adapter: Selects an advertisement for a video request.
 * Can query an external ad server or fall back to internal campaign inventory.
 */
export const selectAdForVideo = (videoId, type = "pre-roll") => {
  const matchingAds = AD_INVENTORY.filter((ad) => ad.active && ad.type === type);
  if (matchingAds.length > 0) {
    const randomIndex = Math.floor(Math.random() * matchingAds.length);
    return matchingAds[randomIndex];
  }
  return AD_INVENTORY[0];
};
