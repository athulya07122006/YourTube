import mongoose from "mongoose";

const likeschema = new mongoose.Schema(
  {
    viewer: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "user",
      required: [true, "Viewer user ID is required"],
      index: true,
    },
    videoid: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "videofiles",
      required: [true, "Video ID is required"],
      index: true,
    },
    likedon: {
      type: Date,
      default: Date.now,
    },
  },
  {
    timestamps: true,
  }
);

// Compound unique index prevents duplicate likes for the same video by the same user
likeschema.index({ viewer: 1, videoid: 1 }, { unique: true });

export default mongoose.models.like || mongoose.model("like", likeschema);
