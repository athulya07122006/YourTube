import mongoose from "mongoose";

const downloadSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "user",
      required: true,
      index: true,
    },
    video: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "videofiles",
      required: true,
      index: true,
    },
    videoTitle: {
      type: String,
      required: true,
      trim: true,
    },
    videoChannel: {
      type: String,
      required: true,
      trim: true,
    },
    fileSize: {
      type: String,
      default: null,
    },
    planAtDownload: {
      type: String,
      enum: ["free", "bronze", "silver", "gold"],
      required: true,
    },
    downloadedAt: {
      type: Date,
      default: Date.now,
      index: true,
    },
    downloadDate: {
      type: String, // YYYY-MM-DD in IST
      required: true,
      index: true,
    },
    tokenConsumed: {
      type: Boolean,
      default: false,
      index: true,
    },
    consumedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

downloadSchema.index({ user: 1, downloadDate: 1 });
downloadSchema.index({ user: 1, downloadedAt: -1 });

export default mongoose.models.download || mongoose.model("download", downloadSchema);
