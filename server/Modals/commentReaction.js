import mongoose from "mongoose";

const commentReactionschema = new mongoose.Schema(
  {
    commentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "comment",
      required: [true, "Comment ID is required"],
      index: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "user",
      required: [true, "User ID is required"],
      index: true,
    },
    reactionType: {
      type: String,
      enum: ["like", "dislike"],
      required: [true, "Reaction type is required (like or dislike)"],
    },
  },
  {
    timestamps: true,
  }
);

// Compound unique index prevents more than 1 active reaction per user per comment
commentReactionschema.index({ commentId: 1, userId: 1 }, { unique: true });

export default mongoose.models.commentreaction ||
  mongoose.model("commentreaction", commentReactionschema);
