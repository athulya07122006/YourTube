import mongoose from "mongoose";

const commentReportschema = new mongoose.Schema(
  {
    commentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "comment",
      required: [true, "Comment ID is required"],
      index: true,
    },
    reporterId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "user",
      required: [true, "Reporter user ID is required"],
      index: true,
    },
    reason: {
      type: String,
      enum: [
        "harassment_bullying",
        "hate_speech",
        "spam_misleading",
        "inappropriate_content",
        "threats_harmful",
        "other",
      ],
      required: [true, "Report reason is required"],
    },
    details: {
      type: String,
      trim: true,
      maxlength: [500, "Report details cannot exceed 500 characters"],
      default: "",
    },
    status: {
      type: String,
      enum: ["pending", "reviewed", "dismissed", "actioned"],
      default: "pending",
      index: true,
    },
  },
  {
    timestamps: true,
  }
);

// Compound unique index prevents duplicate reports by the same user on the same comment
commentReportschema.index({ commentId: 1, reporterId: 1 }, { unique: true });

export default mongoose.models.commentreport ||
  mongoose.model("commentreport", commentReportschema);
