import mongoose from "mongoose";

const moderationLogschema = new mongoose.Schema(
  {
    commentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "comment",
      required: [true, "Comment ID is required"],
      index: true,
    },
    moderatorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "user",
      required: [true, "Moderator user ID is required"],
      index: true,
    },
    action: {
      type: String,
      enum: ["dismiss_report", "hide_comment", "remove_comment", "restore_comment"],
      required: [true, "Moderator action is required"],
    },
    reason: {
      type: String,
      trim: true,
      default: "",
    },
    previousStatus: {
      type: String,
    },
    newStatus: {
      type: String,
    },
    timestamp: {
      type: Date,
      default: Date.now,
      index: true,
    },
  },
  {
    timestamps: true,
  }
);

moderationLogschema.index({ commentId: 1, timestamp: -1 });

export default mongoose.models.moderationlog ||
  mongoose.model("moderationlog", moderationLogschema);
