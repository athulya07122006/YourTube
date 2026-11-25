/**
 * SINGLE SOURCE OF TRUTH FOR YOURTUBE SUBSCRIPTION PLANS
 *
 * Rules:
 * - Free: ₹0, 5 min watch limit on premium videos, 1 download/day, with ads
 * - Bronze: ₹10, 7 min watch limit on premium videos, 5 downloads/day, with ads
 * - Silver: ₹50, 10 min watch limit on premium videos, 10 downloads/day, ad-free
 * - Gold: ₹100, unlimited watch limit on premium videos, 25 downloads/day, ad-free
 * - Paid plans duration: 30 days
 * - Currency: INR (Razorpay paise: x100)
 */

export const PLANS = {
  free: {
    id: "free",
    name: "Free",
    priceINR: 0,
    pricePaise: 0,
    durationDays: 0,
    rank: 0,
    watchLimitMinutes: 5,
    downloadsPerDay: 1,
    adFree: false,
    description: "Standard access with daily allowances and basic viewing.",
    features: [
      "5 minutes watch limit per premium video",
      "1 video download per day",
      "Standard video streaming with ads",
      "Community comment & reaction participation",
    ],
  },
  bronze: {
    id: "bronze",
    name: "Bronze",
    priceINR: 10,
    pricePaise: 1000, // 10 * 100 paise
    durationDays: 30,
    rank: 1,
    watchLimitMinutes: 7,
    downloadsPerDay: 5,
    adFree: false,
    description: "Starter upgrade with extended premium watch time and 5 daily downloads.",
    features: [
      "7 minutes watch limit per premium video",
      "5 video downloads per day",
      "Standard video streaming with ads",
      "Bronze membership badge on your profile",
    ],
  },
  silver: {
    id: "silver",
    name: "Silver",
    priceINR: 50,
    pricePaise: 5000, // 50 * 100 paise
    durationDays: 30,
    rank: 2,
    watchLimitMinutes: 10,
    downloadsPerDay: 10,
    adFree: true,
    description: "Most popular: 100% ad-free experience with 10 daily downloads.",
    features: [
      "10 minutes watch limit per premium video",
      "10 video downloads per day",
      "100% Ad-Free video streaming",
      "Silver supporter badge on your profile",
    ],
  },
  gold: {
    id: "gold",
    name: "Gold",
    priceINR: 100,
    pricePaise: 10000, // 100 * 100 paise
    durationDays: 30,
    rank: 3,
    watchLimitMinutes: null, // Unlimited
    downloadsPerDay: 25,
    adFree: true,
    description: "VIP access: unlimited watch time on all videos and 25 downloads daily.",
    features: [
      "Unlimited watch time on all premium videos",
      "25 video downloads per day",
      "100% Ad-Free video streaming",
      "Gold VIP crown badge on your profile",
      "Priority customer support",
    ],
  },
};

export const DOWNLOAD_LIMITS = {
  free: PLANS.free.downloadsPerDay,
  bronze: PLANS.bronze.downloadsPerDay,
  silver: PLANS.silver.downloadsPerDay,
  gold: PLANS.gold.downloadsPerDay,
};

export const WATCH_LIMIT_MINUTES = {
  free: PLANS.free.watchLimitMinutes,
  bronze: PLANS.bronze.watchLimitMinutes,
  silver: PLANS.silver.watchLimitMinutes,
  gold: PLANS.gold.watchLimitMinutes,
};

export const PLAN_NAMES = {
  free: PLANS.free.name,
  bronze: PLANS.bronze.name,
  silver: PLANS.silver.name,
  gold: PLANS.gold.name,
};

/**
 * Returns the effective plan for a user.
 * If user has no plan or if planExpiresAt is in the past, defaults to "free".
 * Used everywhere plan privileges (downloads, watch limits, ads) are verified.
 */
export const getEffectivePlan = (user) => {
  if (!user || !user.plan) return "free";
  const plan = String(user.plan).toLowerCase();
  if (!PLANS[plan] || plan === "free") return "free";
  if (user.planExpiresAt && new Date(user.planExpiresAt) < new Date()) {
    return "free";
  }
  return plan;
};

/**
 * Returns the daily download quota limit for a given plan.
 */
export const getPlanLimit = (plan) => {
  const effective = plan ? String(plan).toLowerCase() : "free";
  return PLANS[effective]?.downloadsPerDay ?? PLANS.free.downloadsPerDay;
};

/**
 * Returns watch limit in seconds for a given plan.
 * Returns null if unlimited (e.g. Gold).
 */
export const getWatchLimitSeconds = (plan) => {
  const effective = plan ? String(plan).toLowerCase() : "free";
  const limitMinutes = PLANS[effective]?.watchLimitMinutes;
  return limitMinutes === null || limitMinutes === undefined
    ? null
    : limitMinutes * 60;
};

/**
 * Returns whether a given plan is ad-free.
 */
export const isAdFreePlan = (plan) => {
  const effective = plan ? String(plan).toLowerCase() : "free";
  return !!PLANS[effective]?.adFree;
};

/**
 * Returns today's UTC date string in YYYY-MM-DD format.
 */
export const getUtcDateString = (date = new Date()) => {
  return date.toISOString().slice(0, 10);
};

/**
 * Returns the exact Date of the start of the next UTC day (midnight 00:00:00 UTC).
 */
export const getNextUtcMidnight = (date = new Date()) => {
  return new Date(
    Date.UTC(
      date.getUTCFullYear(),
      date.getUTCMonth(),
      date.getUTCDate() + 1,
      0,
      0,
      0
    )
  );
};
