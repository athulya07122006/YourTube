import Comment from "../Modals/comment.js";

/**
 * Default Prohibited Word List
 * Includes common English, Hinglish, and South Asian profanities/slurs.
 * Can be augmented dynamically via PROHIBITED_WORDS environment variable.
 */
const DEFAULT_PROHIBITED_WORDS = [
  // English profanities & slurs
  "fuck", "fucking", "fucker", "fuk", "shit", "shitty", "bullshit", "bitch",
  "bitching", "asshole", "bastard", "cunt", "dick", "pussy", "whore", "slut",
  "motherfucker", "nigger", "faggot", "kill yourself", "kys",
  // Hinglish / Hindi abusive terms (Roman & Devanagari script)
  "madarchod", "behenchod", "bhenchod", "chutiya", "chutiye", "gandu", "bhosdike",
  "harami", "kutta", "randi", "saala", "kameena",
  "मादरचोद", "बहनचोद", "चूतिया", "हरामी", "भोसड़ीके", "कमीना",
  // Malayalam abusive terms (Manglish & Malayalam script)
  "myre", "maire", "pulle", "thendi", "thayoli", "kunna", "nayinte",
  "മൈര്", "മൈരേ", "പുല്ലേ", "തെണ്ടി", "തന്തയില്ലാത്തവൻ",
  // Tamil abusive terms (Tanglish & Tamil script)
  "thevidiya", "sunni", "punda", "otha", "gomma",
  "தேவிடியா", "சுன்னி", "புண்ட"
];

// Load additional words from environment if specified
const getProhibitedWords = () => {
  const envWords = process.env.PROHIBITED_WORDS
    ? process.env.PROHIBITED_WORDS.split(",").map((w) => w.trim().toLowerCase())
    : [];
  return Array.from(new Set([...DEFAULT_PROHIBITED_WORDS, ...envWords]));
};

/**
 * Normalize text for obfuscated profanity detection
 * Maps common leetspeak substitutions and collapses repeated characters
 */
const normalizeObfuscation = (text) => {
  let normalized = text.toLowerCase();

  // Strip zero-width characters and invisible formatting
  normalized = normalized.replace(/[\u200B-\u200D\uFEFF]/g, "");

  // Common leetspeak mappings
  const leetMap = {
    "@": "a",
    "4": "a",
    "8": "b",
    "3": "e",
    "1": "i",
    "!": "i",
    "0": "o",
    "$": "s",
    "5": "s",
    "7": "t",
    "+": "t",
    "v": "u",
  };

  let mapped = "";
  for (let i = 0; i < normalized.length; i++) {
    const char = normalized[i];
    mapped += leetMap[char] || char;
  }

  // Remove intervening punctuation inside words (e.g. f.u.c.k or f*u*c*k or f-u-c-k)
  const dePunct = mapped.replace(/([a-z])[._*\\/\-~^](?=[a-z])/g, "$1");

  // Collapse repeated characters to single (e.g. "fuuuuck" -> "fuck", "biiiiitch" -> "bitch")
  const collapsed = dePunct.replace(/(.)\1+/g, "$1");

  return { mapped, dePunct, collapsed };
};

/**
 * Strip unsafe HTML/script tags while preserving legitimate Unicode multilingual text
 */
export const sanitizeCommentBody = (text) => {
  if (!text) return "";
  // Strip HTML tags and entities
  let clean = text.replace(/<[^>]*>?/gm, "");
  // Replace potential script injection attributes
  clean = clean.replace(/javascript:/gi, "");
  return clean.trim();
};

/**
 * Intelligent Content Moderation Service
 */
export class ModerationService {
  /**
   * Main moderation inspection method
   * @param {Object} params
   * @param {string} params.text - The raw comment text
   * @param {string} params.userId - Authenticated user's MongoDB ObjectId
   * @param {string} params.videoId - Target video's MongoDB ObjectId
   * @param {string} [params.commentId] - Existing comment ID if editing
   */
  static async evaluateComment({ text, userId, videoId, commentId = null }) {
    const flags = [];
    let moderationStatus = "visible";
    let rejectionReason = null;

    // 1. INPUT VALIDATION: Length and Emptiness
    if (!text || typeof text !== "string" || !text.trim()) {
      return {
        isAllowed: false,
        rejectionReason: "Comment body cannot be empty.",
        moderationStatus: "removed",
        flags: ["empty_input"],
        cleanedBody: "",
      };
    }

    const cleanedBody = sanitizeCommentBody(text);
    const maxLen = parseInt(process.env.MAX_COMMENT_LENGTH || "1000", 10);
    if (cleanedBody.length > maxLen) {
      return {
        isAllowed: false,
        rejectionReason: `Comment exceeds maximum permitted length of ${maxLen} characters.`,
        moderationStatus: "removed",
        flags: ["max_length_exceeded"],
        cleanedBody,
      };
    }

    // 2. REPEATED SPECIAL CHARACTER & SYMBOL SPAM DETECTION
    // Detect excessive repeated symbols like !!!!!!!, ????????, *********, @@@@@@@@
    const repeatedSymbolsRegex = /([!?*@#$%^&_+=~`|\\/:;<>.,\-])\1{4,}/g;
    if (repeatedSymbolsRegex.test(cleanedBody)) {
      flags.push("excessive_symbols");
    }

    // Meaningless repetitive character spam (e.g. 10 or more identical consecutive characters)
    const repetitiveCharRegex = /(.)\1{9,}/gu;
    if (repetitiveCharRegex.test(cleanedBody)) {
      flags.push("repetitive_content");
    }

    // Check ratio of meaningless symbols to letters if comment is moderately long
    if (cleanedBody.length >= 15) {
      // Count letters (including all Unicode scripts: Indic, Arabic, CJK, Latin, etc.)
      const letterMatches = cleanedBody.match(/[\p{L}\p{N}]/gu) || [];
      const letterCount = letterMatches.length;
      const symbolCount = cleanedBody.length - letterCount;
      const symbolRatio = symbolCount / cleanedBody.length;

      // If over 70% of characters are non-alphanumeric symbols
      if (symbolRatio > 0.7 && letterCount < 4) {
        flags.push("excessive_symbols");
      }
    }

    // 3. ABUSIVE LANGUAGE & PROFANITY DETECTION
    const prohibitedWords = getProhibitedWords();
    const { mapped, dePunct, collapsed } = normalizeObfuscation(cleanedBody);
    const lowerBody = cleanedBody.toLowerCase();

    for (const badWord of prohibitedWords) {
      // Escape for regex
      const escaped = badWord.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      // Use boundary-aware regex to avoid false positives (e.g. "classic", "hello")
      const wordRegex = new RegExp(`(^|\\b|\\s)${escaped}(\\b|\\s|$)`, "i");

      if (
        wordRegex.test(lowerBody) ||
        wordRegex.test(mapped) ||
        wordRegex.test(dePunct) ||
        wordRegex.test(collapsed)
      ) {
        flags.push("abusive_language");
        rejectionReason = "Comment contains prohibited or abusive language.";
        break;
      }
    }

    // 4. SPAM & SCAM DETECTION
    // Check for suspicious promotional links or phishing patterns
    const urlPattern = /(https?:\/\/[^\s]+|www\.[^\s]+|bit\.ly\/[^\s]+|t\.me\/[^\s]+|tinyurl\.com\/[^\s]+)/gi;
    const urlMatches = cleanedBody.match(urlPattern) || [];

    if (urlMatches.length >= 2) {
      flags.push("excessive_links");
      rejectionReason = "Comment contains excessive links or promotional spam.";
    }

    const scamKeywords = [
      "free crypto", "free bitcoin", "whatsapp me", "contact on whatsapp",
      "telegram @", "invest and earn", "guaranteed profit", "dm for details",
      "subscribe to my channel for free", "make money online fast"
    ];

    for (const keyword of scamKeywords) {
      if (cleanedBody.toLowerCase().includes(keyword)) {
        flags.push("promotional_spam");
        rejectionReason = "Comment blocked: promotional spam or scam keywords detected.";
        break;
      }
    }

    // Check for user spamming identical comment recently on this video
    if (userId && videoId) {
      const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000);
      const duplicateComment = await Comment.findOne({
        userid: userId,
        videoid: videoId,
        commentbody: cleanedBody,
        createdAt: { $gte: fiveMinutesAgo },
        ...(commentId ? { _id: { $ne: commentId } } : {}),
      });

      if (duplicateComment) {
        flags.push("duplicate_spam");
        rejectionReason = "You have already posted an identical comment recently.";
      }

      // Check posting frequency (flood protection: max 5 comments in 1 minute)
      const oneMinuteAgo = new Date(Date.now() - 60 * 1000);
      const recentCommentsCount = await Comment.countDocuments({
        userid: userId,
        createdAt: { $gte: oneMinuteAgo },
      });

      if (recentCommentsCount >= 6) {
        flags.push("posting_frequency_exceeded");
        rejectionReason = "You are posting comments too quickly. Please wait a moment.";
      }
    }

    // 5. MODERATION DECISION
    // Category A: Abusive language -> AUTOMATICALLY BLOCKED
    if (flags.includes("abusive_language")) {
      return {
        isAllowed: false,
        rejectionReason: rejectionReason || "Comment contains abusive or prohibited language.",
        moderationStatus: "removed",
        flags,
        cleanedBody,
      };
    }

    // Category B: Spam comments (duplicate, frequency flood, promotional, excessive links) -> AUTOMATICALLY BLOCKED
    if (
      flags.includes("duplicate_spam") ||
      flags.includes("posting_frequency_exceeded") ||
      flags.includes("promotional_spam") ||
      flags.includes("excessive_links")
    ) {
      return {
        isAllowed: false,
        rejectionReason: rejectionReason || "Comment blocked: spam behavior or promotional content detected.",
        moderationStatus: "removed",
        flags,
        cleanedBody,
      };
    }

    // Category C: Repeated special characters & repetitive spam -> AUTOMATICALLY BLOCKED
    if (flags.includes("excessive_symbols") || flags.includes("repetitive_content")) {
      return {
        isAllowed: false,
        rejectionReason: rejectionReason || "Comment blocked: excessive repeated characters or symbols detected.",
        moderationStatus: "removed",
        flags,
        cleanedBody,
      };
    }

    // Category D: Legitimate comments -> APPROVED & PUBLISHED
    return {
      isAllowed: true,
      rejectionReason: null,
      moderationStatus: "visible",
      flags,
      cleanedBody,
    };
  }
}

export default ModerationService;
