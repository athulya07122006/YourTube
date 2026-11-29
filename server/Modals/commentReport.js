import mongoose from "mongoose";

const commentReportschema = new mongoose.Schema(
  {
    commentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "comment",
      required: [true, "Comment ID is required"],
      index: true,
    },
    commentText: {
      type: String,
      default: "",
    },
    commentAuthorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "user",
      index: true,
    },
    commentAuthorName: {
      type: String,
      default: "",
    },
    reporterId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "user",
      required: [true, "Reporter user ID is required"],
      index: true,
    },
    reporterName: {
      type: String,
      default: "",
    },
    videoId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "videofiles",
      required: [true, "Video ID is required"],
      index: true,
    },
    videoTitle: {
      type: String,
      default: "",
    },
    videoOwnerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "user",
      required: [true, "Video owner user ID is required"],
      index: true,
    },
    reason: {
      type: String,
      enum: [
        "harassment_bullying",
        "hate_speech",
        "abusive_language",
        "spam_misleading",
        "sexual_inappropriate",
        "threats_violence",
        "other",
      ],
      required: [true, "Report reason is required"],
      index: true,
    },
    details: {
      type: String,
      trim: true,
      maxlength: [500, "Report details cannot exceed 500 characters"],
      default: "",
    },
    status: {
      type: String,
      enum: ["pending", "reviewed", "resolved", "dismissed"],
      default: "pending",
      index: true,
    },
    resolvedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "user",
    },
    actionTaken: {
      type: String,
      enum: ["none", "deleted_comment", "dismissed", "reviewed"],
      default: "none",
    },
    actionNote: {
      type: String,
      default: "",
    },
    actionTimestamp: {
      type: Date,
    },
  },
  {
    timestamps: true,
  }
);

// Compound unique index prevents duplicate reports by the same user on the same comment
commentReportschema.index({ commentId: 1, reporterId: 1 }, { unique: true });
commentReportschema.index({ videoOwnerId: 1, status: 1, createdAt: -1 });

export default mongoose.models.commentreport ||
  mongoose.model("commentreport", commentReportschema);
