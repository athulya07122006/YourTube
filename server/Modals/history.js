import mongoose from "mongoose";

const historyschema = new mongoose.Schema(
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
    watchedon: {
      type: Date,
      default: Date.now,
    },
  },
  {
    timestamps: true,
  }
);

historyschema.index({ viewer: 1, watchedon: -1 });

export default mongoose.models.history || mongoose.model("history", historyschema);
