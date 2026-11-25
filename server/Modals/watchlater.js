import mongoose from "mongoose";

const watchlaterschema = new mongoose.Schema(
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
    savedon: {
      type: Date,
      default: Date.now,
    },
  },
  {
    timestamps: true,
  }
);

// Compound unique index prevents duplicate watch later entries
watchlaterschema.index({ viewer: 1, videoid: 1 }, { unique: true });

export default mongoose.models.watchlater || mongoose.model("watchlater", watchlaterschema);
