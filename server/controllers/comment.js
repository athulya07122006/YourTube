import mongoose from "mongoose";
import Comment from "../Modals/comment.js";
import CommentReaction from "../Modals/commentReaction.js";
import CommentReport from "../Modals/commentReport.js";
import ModerationLog from "../Modals/moderationLog.js";
import Video from "../Modals/video.js";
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
    const targetVideo = await Video.findById(existingComment.videoid);
    const isVideoOwner =
      targetVideo && targetVideo.uploader?.toString() === req.user._id.toString();
    const isMod =
      req.user.isModerator ||
      req.user.role === "moderator" ||
      req.user.role === "admin";

    if (!isOwner && !isVideoOwner && !isMod) {
      return res.status(403).json({
        message: "Forbidden: You do not have permission to delete this comment.",
      });
    }

    // Clean up reactions and resolve any outstanding reports
    await Promise.all([
      Comment.findByIdAndDelete(_id),
      CommentReaction.deleteMany({ commentId: _id }),
      CommentReport.updateMany(
        { commentId: _id },
        {
          $set: {
            status: "resolved",
            actionTaken: "deleted_comment",
            resolvedBy: req.user._id,
            actionTimestamp: new Date(),
            actionNote: isVideoOwner
              ? "Deleted by video owner"
              : isOwner
              ? "Deleted by comment author"
              : "Deleted by moderator",
          },
        }
      ),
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
    console.error("Translation error:", error.internalMessage || error.message);
    if (error.isConfigError) {
      return res.status(503).json({
        message: "Translation service is currently unavailable. Please try again later.",
        code: "TRANSLATION_UNCONFIGURED",
      });
    }
    if (error.statusCode === 503) {
      return res.status(503).json({
        message: "Translation service is temporarily unavailable. Please try again later.",
        code: error.code || "TRANSLATION_RETRYABLE",
      });
    }
    if (error.isRateLimit || error.statusCode === 429) {
      return res.status(429).json({
        message: "Translation service is busy right now. Please try again in a moment.",
        code: "TRANSLATION_RATE_LIMITED",
      });
    }
    if (error.isTimeout || error.statusCode === 504) {
      return res.status(504).json({
        message: "Translation request timed out. Please try again.",
        code: "TRANSLATION_TIMEOUT",
      });
    }
    return res.status(502).json({
      message: "Translation failed. Please try again later.",
      code: "TRANSLATION_FAILED",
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
    "abusive_language",
    "spam_misleading",
    "sexual_inappropriate",
    "threats_violence",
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

    // Fetch video to associate the report with the video creator (uploader)
    const targetVideo = await Video.findById(targetComment.videoid);

    // Create report record with complete audit snapshot
    const newReport = await CommentReport.create({
      commentId,
      commentText: targetComment.commentbody,
      commentAuthorId: targetComment.userid,
      commentAuthorName: targetComment.usercommented,
      reporterId,
      reporterName: req.user.channelname || req.user.name || "User",
      videoId: targetComment.videoid,
      videoTitle: targetVideo?.videotitle || "Video",
      videoOwnerId: targetVideo?.uploader,
      reason,
      details: sanitizeCommentBody(details || ""),
      status: "pending",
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
      message: "Thank you for reporting. The video creator and moderation team will review this comment.",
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

/**
 * 11. Creator Moderation: Get Reported Comments for videos uploaded by current user
 * GET /comment/creator/reported-comments
 * Requires verified authentication.
 * Strict Authorization: Only returns reports for videos OWNED by req.user._id.
 */
export const getCreatorReportedComments = async (req, res) => {
  if (!req.user?._id) {
    return res.status(401).json({ message: "Authentication required to view reported comments." });
  }

  const videoOwnerId = req.user._id;
  const page = parseInt(req.query.page, 10) || 1;
  const limit = parseInt(req.query.limit, 10) || 20;
  const skip = (page - 1) * limit;

  const filter = { videoOwnerId };
  if (req.query.status && req.query.status !== "all") {
    filter.status = req.query.status;
  }

  try {
    const [reports, totalReports] = await Promise.all([
      CommentReport.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .populate("reporterId", "name channelname image")
        .populate("commentAuthorId", "name channelname image")
        .populate("commentId", "commentbody moderationStatus reportsCount commentedon")
        .populate("videoId", "videotitle filepath")
        .lean(),
      CommentReport.countDocuments(filter),
    ]);

    const formattedReports = reports.map((r) => {
      const isCommentRemoved =
        !r.commentId || r.commentId.moderationStatus === "removed";

      return {
        _id: r._id,
        commentId: r.commentId?._id || r.commentId,
        commentText:
          r.commentText || r.commentId?.commentbody || "[Comment Unavailable]",
        commentAuthor: r.commentAuthorId
          ? {
              _id: r.commentAuthorId._id,
              name:
                r.commentAuthorId.channelname ||
                r.commentAuthorId.name ||
                r.commentAuthorName ||
                "Anonymous",
              image: r.commentAuthorId.image || "https://github.com/shadcn.png",
            }
          : {
              name: r.commentAuthorName || "Anonymous",
              image: "https://github.com/shadcn.png",
            },
        reporter: r.reporterId
          ? {
              _id: r.reporterId._id,
              name:
                r.reporterId.channelname ||
                r.reporterId.name ||
                r.reporterName ||
                "Reporter",
              image: r.reporterId.image || "https://github.com/shadcn.png",
            }
          : {
              name: r.reporterName || "Reporter",
              image: "https://github.com/shadcn.png",
            },
        videoId: r.videoId?._id || r.videoId,
        videoTitle: r.videoTitle || r.videoId?.videotitle || "Untitled Video",
        reason: r.reason,
        details: r.details || "",
        status: r.status,
        actionTaken: r.actionTaken,
        actionNote: r.actionNote,
        createdAt: r.createdAt,
        actionTimestamp: r.actionTimestamp,
        isCommentActive: !isCommentRemoved,
      };
    });

    return res.status(200).json({
      success: true,
      reports: formattedReports,
      totalReports,
      page,
      totalPages: Math.ceil(totalReports / limit) || 1,
    });
  } catch (error) {
    console.error("Get creator reported comments error:", error);
    return res.status(500).json({ message: "Failed to fetch reported comments." });
  }
};

/**
 * 12. Creator Moderation Action: Take action on a reported comment
 * POST /comment/creator/reports/:reportId/action
 * Requires verified authentication.
 * Actions: 'delete_comment', 'dismiss_report', 'mark_reviewed'
 * Strict Authorization: Only the video owner can take action.
 */
export const handleCreatorReportAction = async (req, res) => {
  if (!req.user?._id) {
    return res.status(401).json({ message: "Authentication required." });
  }

  const { reportId } = req.params;
  const { action, reason } = req.body;

  if (!mongoose.Types.ObjectId.isValid(reportId)) {
    return res.status(400).json({ message: "Invalid report ID format." });
  }

  const validActions = ["delete_comment", "dismiss_report", "mark_reviewed"];
  if (!action || !validActions.includes(action)) {
    return res.status(400).json({
      message: `Invalid action. Must be one of: ${validActions.join(", ")}`,
    });
  }

  try {
    const report = await CommentReport.findById(reportId);
    if (!report) {
      return res.status(404).json({ message: "Report not found." });
    }

    // Strict Authorization: Must be the owner of the video under which the comment was posted
    if (report.videoOwnerId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        message: "Forbidden: You do not own the video associated with this reported comment.",
      });
    }

    if (action === "delete_comment") {
      // Soft-delete comment by updating moderationStatus to 'removed'
      // This immediately removes it from public view while preserving IDs
      await Comment.findByIdAndUpdate(report.commentId, {
        moderationStatus: "removed",
        reportsCount: 0,
      });

      // Update all pending reports on this comment to resolved
      await CommentReport.updateMany(
        { commentId: report.commentId },
        {
          $set: {
            status: "resolved",
            actionTaken: "deleted_comment",
            resolvedBy: req.user._id,
            actionNote: reason || "Deleted by video owner",
            actionTimestamp: new Date(),
          },
        }
      );

      // Audit log entry
      await ModerationLog.create({
        commentId: report.commentId,
        moderatorId: req.user._id,
        action: "remove_comment",
        reason: reason || "Deleted by video owner after user report",
        previousStatus: "visible",
        newStatus: "removed",
      });

      return res.status(200).json({
        success: true,
        status: "resolved",
        actionTaken: "deleted_comment",
        message: "Comment deleted successfully. Report marked as resolved.",
      });
    } else if (action === "dismiss_report") {
      report.status = "dismissed";
      report.actionTaken = "dismissed";
      report.resolvedBy = req.user._id;
      report.actionTimestamp = new Date();
      report.actionNote = reason || "Dismissed by video owner";
      await report.save();

      // Decrement report count on comment and restore visible status if no longer above threshold
      const commentDoc = await Comment.findById(report.commentId);
      if (commentDoc) {
        commentDoc.reportsCount = Math.max(0, (commentDoc.reportsCount || 1) - 1);
        if (commentDoc.moderationStatus === "flagged" && commentDoc.reportsCount < 2) {
          commentDoc.moderationStatus = "visible";
          commentDoc.moderationFlags = (commentDoc.moderationFlags || []).filter(
            (f) => f !== "reported_by_users"
          );
        }
        await commentDoc.save();
      }

      // Audit log entry
      await ModerationLog.create({
        commentId: report.commentId,
        moderatorId: req.user._id,
        action: "dismiss_report",
        reason: reason || "Dismissed by video owner",
        previousStatus: "flagged",
        newStatus: "visible",
      });

      return res.status(200).json({
        success: true,
        status: "dismissed",
        actionTaken: "dismissed",
        message: "Report dismissed. Comment remains visible.",
      });
    } else if (action === "mark_reviewed") {
      report.status = "reviewed";
      report.actionTaken = "reviewed";
      report.resolvedBy = req.user._id;
      report.actionTimestamp = new Date();
      report.actionNote = reason || "Marked as reviewed by video owner";
      await report.save();

      return res.status(200).json({
        success: true,
        status: "reviewed",
        actionTaken: "reviewed",
        message: "Report marked as reviewed.",
      });
    }
  } catch (error) {
    console.error("Creator report action error:", error);
    return res.status(500).json({ message: "Failed to apply moderation action." });
  }
};
