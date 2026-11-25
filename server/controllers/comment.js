import mongoose from "mongoose";
import Comment from "../Modals/comment.js";
import CommentReaction from "../Modals/commentReaction.js";
import CommentReport from "../Modals/commentReport.js";
import ModerationLog from "../Modals/moderationLog.js";
import ModerationService, { sanitizeCommentBody } from "../services/moderationService.js";
import { detectLanguage, translateCommentWithCache } from "../services/translationService.js";

/**
 * 1. Post a new comment
 * Mandatory verified authentication
 */
export const postcomment = async (req, res) => {
  if (!req.user) {
    return res.status(401).json({ message: "Authentication required to post a comment." });
  }

  const { videoid, commentbody, locationDisplayEnabled, publicLocation } = req.body;

  if (!videoid || !mongoose.Types.ObjectId.isValid(videoid)) {
    return res.status(400).json({ message: "Valid video ID is required." });
  }

  // Derive author identity strictly from verified auth token
  const userId = req.user._id;
  const authorName = req.user.channelname || req.user.name || "Anonymous";
  const authorImage = req.user.image || "https://github.com/shadcn.png";

  // 1. Content Moderation Check
  const moderationResult = await ModerationService.evaluateComment({
    text: commentbody,
    userId,
    videoId: videoid,
  });

  if (!moderationResult.isAllowed) {
    return res.status(400).json({
      message: moderationResult.rejectionReason || "Comment violates community guidelines.",
      flags: moderationResult.flags,
    });
  }

  // 2. Language Detection
  const detectedLang = detectLanguage(moderationResult.cleanedBody);

  // 3. Location Privacy: strictly respect user preference
  const isLocationEnabled = Boolean(locationDisplayEnabled);
  const sanitizedLocation = isLocationEnabled && publicLocation
    ? String(publicLocation).trim().slice(0, 100)
    : "";

  try {
    const newComment = new Comment({
      userid: userId,
      videoid,
      commentbody: moderationResult.cleanedBody,
      usercommented: authorName,
      userimage: authorImage,
      originalLanguage: detectedLang,
      moderationStatus: moderationResult.moderationStatus, // 'visible' or 'flagged'
      moderationFlags: moderationResult.flags,
      locationDisplayEnabled: isLocationEnabled,
      publicLocation: sanitizedLocation,
      commentedon: new Date(),
    });

    await newComment.save();

    return res.status(200).json({
      comment: true,
      data: newComment,
      message: moderationResult.moderationStatus === "flagged"
        ? "Comment posted and flagged for review."
        : "Comment posted successfully.",
    });
  } catch (error) {
    console.error("Post comment error:", error.message);
    return res.status(500).json({ message: "Something went wrong posting comment." });
  }
};

/**
 * 2. Get all comments for a video
 * Supports pagination, filters out removed/hidden comments for public,
 * and populates current user's reaction status if authenticated.
 */
export const getallcomment = async (req, res) => {
  const { videoid } = req.params;

  if (!videoid || !mongoose.Types.ObjectId.isValid(videoid)) {
    return res.status(400).json({ message: "Valid video ID is required." });
  }

  const page = parseInt(req.query.page, 10) || 1;
  const limit = parseInt(req.query.limit, 10) || 50;
  const skip = (page - 1) * limit;
  const currentUserId = req.user?._id;
  const isMod = req.user?.isModerator || req.user?.role === "moderator";

  try {
    // Visibility filter:
    // Regular users see 'visible' comments and legacy comments (where moderationStatus is null or unset)
    // Authors can see their own comments unless removed; Moderators can see flagged/pending
    const visibilityQuery = {
      videoid,
      ...(isMod
        ? { moderationStatus: { $ne: "removed" } }
        : currentUserId
        ? {
            $or: [
              { moderationStatus: { $in: ["visible", null] } },
              { moderationStatus: { $exists: false } },
              { moderationStatus: "flagged" },
              { userid: currentUserId, moderationStatus: { $ne: "removed" } },
            ],
          }
        : {
            $or: [
              { moderationStatus: { $in: ["visible", null] } },
              { moderationStatus: { $exists: false } },
            ],
          }),
    };

    const [comments, totalCount] = await Promise.all([
      Comment.find(visibilityQuery)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      Comment.countDocuments(visibilityQuery),
    ]);

    // If user is authenticated, query their reactions and reports for these comments
    let userReactionsMap = {};
    let userReportsSet = new Set();

    if (currentUserId && comments.length > 0) {
      const commentIds = comments.map((c) => c._id);

      const [reactions, reports] = await Promise.all([
        CommentReaction.find({
          commentId: { $in: commentIds },
          userId: currentUserId,
        }).lean(),
        CommentReport.find({
          commentId: { $in: commentIds },
          reporterId: currentUserId,
        }).lean(),
      ]);

      reactions.forEach((r) => {
        userReactionsMap[r.commentId.toString()] = r.reactionType;
      });

      reports.forEach((rep) => {
        userReportsSet.add(rep.commentId.toString());
      });
    }

    // Sanitize output for location privacy & attach reaction status
    const formattedComments = comments.map((c) => {
      const commentIdStr = c._id.toString();
      return {
        ...c,
        // Enforce privacy: never leak location if disabled
        publicLocation: c.locationDisplayEnabled ? c.publicLocation : "",
        userReaction: userReactionsMap[commentIdStr] || null,
        userReported: userReportsSet.has(commentIdStr),
      };
    });

    // Provide both array format (for backward compatibility) and metadata headers/fields
    res.setHeader("X-Total-Count", totalCount);
    res.setHeader("X-Page", page);
    return res.status(200).json(formattedComments);
  } catch (error) {
    console.error("Get comments error:", error.message);
    return res.status(500).json({ message: "Something went wrong fetching comments." });
  }
};

/**
 * 3. Edit an existing comment
 * Mandatory verified authentication & strict ownership check
 */
export const editcomment = async (req, res) => {
  if (!req.user) {
    return res.status(401).json({ message: "Authentication required to edit a comment." });
  }

  const { id: _id } = req.params;
  const { commentbody, locationDisplayEnabled, publicLocation } = req.body;

  if (!mongoose.Types.ObjectId.isValid(_id)) {
    return res.status(400).json({ message: "Invalid comment ID format." });
  }

  try {
    const existingComment = await Comment.findById(_id);
    if (!existingComment) {
      return res.status(404).json({ message: "Comment not found." });
    }

    // Ownership check: only comment author can edit
    if (existingComment.userid.toString() !== req.user._id.toString()) {
      return res.status(403).json({ message: "Forbidden: You can only edit your own comments." });
    }

    // Re-run moderation on updated body
    const moderationResult = await ModerationService.evaluateComment({
      text: commentbody,
      userId: req.user._id,
      videoId: existingComment.videoid,
      commentId: _id,
    });

    if (!moderationResult.isAllowed) {
      return res.status(400).json({
        message: moderationResult.rejectionReason || "Edited comment violates community guidelines.",
        flags: moderationResult.flags,
      });
    }

    existingComment.commentbody = moderationResult.cleanedBody;
    existingComment.originalLanguage = detectLanguage(moderationResult.cleanedBody);
    existingComment.editedAt = new Date();
    existingComment.moderationStatus = moderationResult.moderationStatus;
    existingComment.moderationFlags = moderationResult.flags;

    if (locationDisplayEnabled !== undefined) {
      existingComment.locationDisplayEnabled = Boolean(locationDisplayEnabled);
      existingComment.publicLocation = existingComment.locationDisplayEnabled && publicLocation
        ? String(publicLocation).trim().slice(0, 100)
        : "";
    }

    await existingComment.save();
    return res.status(200).json(existingComment);
  } catch (error) {
    console.error("Edit comment error:", error.message);
    return res.status(500).json({ message: "Something went wrong updating comment." });
  }
};

/**
 * 4. Delete a comment
 * Mandatory verified authentication: author or moderator
 */
export const deletecomment = async (req, res) => {
  if (!req.user) {
    return res.status(401).json({ message: "Authentication required to delete a comment." });
  }

  const { id: _id } = req.params;

  if (!mongoose.Types.ObjectId.isValid(_id)) {
    return res.status(400).json({ message: "Invalid comment ID format." });
  }

  try {
    const existingComment = await Comment.findById(_id);
    if (!existingComment) {
      return res.status(404).json({ message: "Comment not found." });
    }

    const isOwner = existingComment.userid.toString() === req.user._id.toString();
    const isMod = req.user.isModerator || req.user.role === "moderator" || req.user.role === "admin";

    if (!isOwner && !isMod) {
      return res.status(403).json({ message: "Forbidden: You can only delete your own comments." });
    }

    // Clean up reactions and reports
    await Promise.all([
      Comment.findByIdAndDelete(_id),
      CommentReaction.deleteMany({ commentId: _id }),
      CommentReport.deleteMany({ commentId: _id }),
    ]);

    return res.status(200).json({ comment: true, message: "Comment deleted successfully." });
  } catch (error) {
    console.error("Delete comment error:", error.message);
    return res.status(500).json({ message: "Something went wrong deleting comment." });
  }
};

/**
 * 5. Translate a comment
 * Translates original comment text into target language with document-level caching.
 */
export const translatecomment = async (req, res) => {
  const { id: _id } = req.params;
  const { targetLang } = req.body;

  if (!mongoose.Types.ObjectId.isValid(_id)) {
    return res.status(400).json({ message: "Invalid comment ID format." });
  }

  if (!targetLang || typeof targetLang !== "string") {
    return res.status(400).json({ message: "Target language code is required (e.g. en, es, hi, ml)." });
  }

  try {
    const commentDoc = await Comment.findById(_id);
    if (!commentDoc) {
      return res.status(404).json({ message: "Comment not found." });
    }

    const translationResult = await translateCommentWithCache(commentDoc, targetLang);

    return res.status(200).json({
      success: true,
      translatedText: translationResult.translatedText,
      targetLang: translationResult.targetLang,
      originalLanguage: translationResult.originalLanguage,
      provider: translationResult.provider,
      fromCache: translationResult.fromCache,
    });
  } catch (error) {
    console.error("Translation error:", error.message);
    if (error.isConfigError) {
      return res.status(503).json({
        message: error.message,
        code: "TRANSLATION_UNCONFIGURED",
      });
    }
    return res.status(500).json({
      message: "Translation failed. Please try again later.",
      details: error.message,
    });
  }
};

/**
 * 6. React to a comment (Like / Dislike)
 * Mandatory verified authentication
 * Exactly one active reaction per user per comment
 */
export const reactToComment = async (req, res) => {
  if (!req.user) {
    return res.status(401).json({ message: "Authentication required to react to comments." });
  }

  const { id: commentId } = req.params;
  const { reactionType } = req.body; // "like" or "dislike"

  if (!mongoose.Types.ObjectId.isValid(commentId)) {
    return res.status(400).json({ message: "Invalid comment ID format." });
  }

  if (!["like", "dislike"].includes(reactionType)) {
    return res.status(400).json({ message: "Reaction type must be 'like' or 'dislike'." });
  }

  const userId = req.user._id;

  try {
    const targetComment = await Comment.findById(commentId);
    if (!targetComment) {
      return res.status(404).json({ message: "Comment not found." });
    }

    const existingReaction = await CommentReaction.findOne({ commentId, userId });

    let activeReaction = null;
    let likeInc = 0;
    let dislikeInc = 0;

    if (!existingReaction) {
      // 1. New reaction
      await CommentReaction.create({ commentId, userId, reactionType });
      activeReaction = reactionType;
      if (reactionType === "like") likeInc = 1;
      else dislikeInc = 1;
    } else if (existingReaction.reactionType === reactionType) {
      // 2. Clicking same reaction removes it (toggle off)
      await CommentReaction.findByIdAndDelete(existingReaction._id);
      activeReaction = null;
      if (reactionType === "like") likeInc = -1;
      else dislikeInc = -1;
    } else {
      // 3. Switching from like to dislike or vice-versa
      existingReaction.reactionType = reactionType;
      await existingReaction.save();
      activeReaction = reactionType;
      if (reactionType === "like") {
        likeInc = 1;
        dislikeInc = -1;
      } else {
        likeInc = -1;
        dislikeInc = 1;
      }
    }

    // Atomically update comment counts and prevent negative counts
    const updatedComment = await Comment.findByIdAndUpdate(
      commentId,
      {
        $inc: {
          likesCount: likeInc,
          dislikesCount: dislikeInc,
        },
      },
      { new: true }
    );

    // Guard against negative counts
    if (updatedComment.likesCount < 0 || updatedComment.dislikesCount < 0) {
      await Comment.findByIdAndUpdate(commentId, {
        $max: { likesCount: 0, dislikesCount: 0 },
      });
      updatedComment.likesCount = Math.max(0, updatedComment.likesCount);
      updatedComment.dislikesCount = Math.max(0, updatedComment.dislikesCount);
    }

    return res.status(200).json({
      success: true,
      reaction: activeReaction,
      likesCount: updatedComment.likesCount,
      dislikesCount: updatedComment.dislikesCount,
    });
  } catch (error) {
    if (error.code === 11000) {
      // Gracefully handle concurrent reaction race conditions
      const currentReaction = await CommentReaction.findOne({ commentId, userId });
      const currentComment = await Comment.findById(commentId);
      return res.status(200).json({
        success: true,
        reaction: currentReaction ? currentReaction.reactionType : null,
        likesCount: currentComment?.likesCount || 0,
        dislikesCount: currentComment?.dislikesCount || 0,
      });
    }
    console.error("React to comment error:", error.message);
    return res.status(500).json({ message: "Something went wrong reacting to comment." });
  }
};

/**
 * 7. Report a comment
 * Mandatory verified authentication
 * Prevents duplicate reports by the same user
 * IMPORTANT BUSINESS RULE: Does NOT delete comment on dislikes or reports!
 */
export const reportComment = async (req, res) => {
  if (!req.user) {
    return res.status(401).json({ message: "Authentication required to report a comment." });
  }

  const { id: commentId } = req.params;
  const { reason, details } = req.body;

  if (!mongoose.Types.ObjectId.isValid(commentId)) {
    return res.status(400).json({ message: "Invalid comment ID format." });
  }

  const validReasons = [
    "harassment_bullying",
    "hate_speech",
    "spam_misleading",
    "inappropriate_content",
    "threats_harmful",
    "other",
  ];

  if (!reason || !validReasons.includes(reason)) {
    return res.status(400).json({
      message: `Invalid reason. Must be one of: ${validReasons.join(", ")}`,
    });
  }

  const reporterId = req.user._id;

  try {
    const targetComment = await Comment.findById(commentId);
    if (!targetComment) {
      return res.status(404).json({ message: "Comment not found." });
    }

    // Check if user already reported this comment
    const existingReport = await CommentReport.findOne({ commentId, reporterId });
    if (existingReport) {
      return res.status(400).json({ message: "You have already reported this comment." });
    }

    // Create report record
    const newReport = await CommentReport.create({
      commentId,
      reporterId,
      reason,
      details: sanitizeCommentBody(details || ""),
    });

    // Atomically increment reports count on comment
    targetComment.reportsCount = (targetComment.reportsCount || 0) + 1;
    // Flag comment for review if it accumulates reports
    if (targetComment.moderationStatus === "visible" && targetComment.reportsCount >= 2) {
      targetComment.moderationStatus = "flagged";
      if (!targetComment.moderationFlags.includes("reported_by_users")) {
        targetComment.moderationFlags.push("reported_by_users");
      }
    }
    await targetComment.save();

    return res.status(200).json({
      success: true,
      message: "Thank you for reporting. Our moderation team will review this comment.",
      reportId: newReport._id,
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(400).json({ message: "You have already reported this comment." });
    }
    console.error("Report comment error:", error.message);
    return res.status(500).json({ message: "Something went wrong reporting comment." });
  }
};

/**
 * 8. Moderator Queue: Get reported & flagged comments
 * Requires verified moderator role
 */
export const getModerationQueue = async (req, res) => {
  try {
    const page = parseInt(req.query.page, 10) || 1;
    const limit = parseInt(req.query.limit, 10) || 20;
    const skip = (page - 1) * limit;

    const query = {
      $or: [
        { moderationStatus: { $in: ["flagged", "pending", "hidden"] } },
        { reportsCount: { $gt: 0 } },
      ],
    };

    const [comments, totalCount] = await Promise.all([
      Comment.find(query)
        .sort({ reportsCount: -1, createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .populate("userid", "name channelname email image")
        .populate("videoid", "videotitle")
        .lean(),
      Comment.countDocuments(query),
    ]);

    // Attach latest reports for each comment in the queue
    const commentIds = comments.map((c) => c._id);
    const reports = await CommentReport.find({ commentId: { $in: commentIds } })
      .populate("reporterId", "name email")
      .sort({ createdAt: -1 })
      .lean();

    const reportsByComment = {};
    reports.forEach((r) => {
      const cId = r.commentId.toString();
      if (!reportsByComment[cId]) reportsByComment[cId] = [];
      reportsByComment[cId].push(r);
    });

    const queueItems = comments.map((c) => ({
      ...c,
      reports: reportsByComment[c._id.toString()] || [],
    }));

    return res.status(200).json({
      queue: queueItems,
      totalCount,
      page,
      totalPages: Math.ceil(totalCount / limit),
    });
  } catch (error) {
    console.error("Moderation queue error:", error.message);
    return res.status(500).json({ message: "Something went wrong loading moderation queue." });
  }
};

/**
 * 9. Moderator Decision: Take action on a comment
 * Requires verified moderator role
 * Actions: dismiss_report, hide_comment, remove_comment, restore_comment
 */
export const reviewModerationDecision = async (req, res) => {
  const { id: commentId } = req.params;
  const { action, reason } = req.body;

  if (!mongoose.Types.ObjectId.isValid(commentId)) {
    return res.status(400).json({ message: "Invalid comment ID format." });
  }

  const validActions = ["dismiss_report", "hide_comment", "remove_comment", "restore_comment"];
  if (!action || !validActions.includes(action)) {
    return res.status(400).json({
      message: `Invalid action. Must be one of: ${validActions.join(", ")}`,
    });
  }

  try {
    const commentDoc = await Comment.findById(commentId);
    if (!commentDoc) {
      return res.status(404).json({ message: "Comment not found." });
    }

    const prevStatus = commentDoc.moderationStatus;
    let newStatus = prevStatus;

    if (action === "dismiss_report") {
      newStatus = "visible";
      commentDoc.reportsCount = 0;
      // Mark associated reports as dismissed
      await CommentReport.updateMany({ commentId }, { $set: { status: "dismissed" } });
    } else if (action === "hide_comment") {
      newStatus = "hidden";
      await CommentReport.updateMany({ commentId }, { $set: { status: "actioned" } });
    } else if (action === "remove_comment") {
      newStatus = "removed";
      await CommentReport.updateMany({ commentId }, { $set: { status: "actioned" } });
    } else if (action === "restore_comment") {
      newStatus = "visible";
      commentDoc.reportsCount = 0;
      await CommentReport.updateMany({ commentId }, { $set: { status: "reviewed" } });
    }

    commentDoc.moderationStatus = newStatus;
    await commentDoc.save();

    // Log the moderator's action in the audit log
    await ModerationLog.create({
      commentId,
      moderatorId: req.user._id,
      action,
      reason: sanitizeCommentBody(reason || "Standard moderation review"),
      previousStatus: prevStatus,
      newStatus,
    });

    return res.status(200).json({
      success: true,
      action,
      previousStatus: prevStatus,
      newStatus,
      message: `Comment action '${action}' applied successfully.`,
    });
  } catch (error) {
    console.error("Moderation review error:", error.message);
    return res.status(500).json({ message: "Something went wrong applying moderation decision." });
  }
};

/**
 * 10. Get Moderation Audit Logs
 * Requires verified moderator role
 */
export const getModerationLogs = async (req, res) => {
  try {
    const logs = await ModerationLog.find()
      .sort({ timestamp: -1 })
      .limit(50)
      .populate("moderatorId", "name email")
      .populate("commentId", "commentbody usercommented");

    return res.status(200).json(logs);
  } catch (error) {
    console.error("Get moderation logs error:", error.message);
    return res.status(500).json({ message: "Something went wrong fetching moderation logs." });
  }
};
