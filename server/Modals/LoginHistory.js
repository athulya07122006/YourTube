import mongoose from "mongoose";

const loginHistorySchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "user",
      required: true,
      index: true,
    },
    hashedDeviceId: {
      type: String,
      index: true,
    },
    deviceName: {
      type: String,
      default: "Unknown Device",
    },
    browser: {
      type: String,
      default: "Unknown",
    },
    os: {
      type: String,
      default: "Unknown",
    },
    ip: {
      type: String,
    },
    status: {
      type: String,
      enum: ["allowed", "otp_required", "otp_verified", "otp_failed", "blocked"],
      default: "allowed",
    },
    reason: {
      type: String,
    },
  },
  {
    timestamps: true,
  }
);

loginHistorySchema.index({ user: 1, createdAt: -1 });

export default mongoose.models.LoginHistory ||
  mongoose.model("LoginHistory", loginHistorySchema);
