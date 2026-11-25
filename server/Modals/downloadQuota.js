import mongoose from "mongoose";

const downloadQuotaSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "user",
      required: true,
      index: true,
    },
    date: {
      type: String, // YYYY-MM-DD (UTC)
      required: true,
      index: true,
    },
    count: {
      type: Number,
      default: 0,
      min: 0,
    },
  },
  {
    timestamps: true,
  }
);

downloadQuotaSchema.index({ user: 1, date: 1 }, { unique: true });

export default mongoose.models.downloadquota || mongoose.model("downloadquota", downloadQuotaSchema);
