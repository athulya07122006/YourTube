import mongoose from "mongoose";

const videochema = new mongoose.Schema(
  {
    videotitle: {
      type: String,
      required: [true, "Video title is required"],
      trim: true,
    },
    filename: {
      type: String,
      required: [true, "File name is required"],
    },
    filetype: {
      type: String,
      required: [true, "File type is required"],
    },
    filepath: {
      type: String,
      required: [true, "File path is required"],
    },
    filesize: {
      type: String,
      required: [true, "File size is required"],
    },
    videochanel: {
      type: String,
      required: [true, "Channel name is required"],
      trim: true,
    },
    uploader: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "user",
      required: [true, "Uploader user ID is required"],
      index: true,
    },
    Like: {
      type: Number,
      default: 0,
      min: 0,
    },
    views: {
      type: Number,
      default: 0,
      min: 0,
    },
    downloadCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    isPremium: {
      type: Boolean,
      default: false,
      index: true,
    },
    duration: {
      type: Number,
      default: 0,
    },
    storageType: {
      type: String,
      enum: ["local", "r2", "s3"],
      default: "local",
    },
    storageKey: {
      type: String,
    },
    status: {
      type: String,
      enum: ["active", "deleting"],
      default: "active",
      index: true,
    },
    deletingAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

// Search indexes
videochema.index({ videotitle: "text", videochanel: "text" });
videochema.index({ createdAt: -1 });

export default mongoose.models.videofiles || mongoose.model("videofiles", videochema);
