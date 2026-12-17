import mongoose from "mongoose";

const otpChallengeSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "user",
      required: true,
      index: true,
    },
    challengeId: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    hashedOtp: {
      type: String,
      required: true,
    },
    deliveryMethod: {
      type: String,
      enum: ["email", "sms"],
      default: "email",
    },
    deliveryStatus: {
      type: String,
      enum: ["pending", "sent", "failed"],
      default: "pending",
    },
    destination: {
      type: String,
      required: true,
    },
    attempts: {
      type: Number,
      default: 0,
    },
    maxAttempts: {
      type: Number,
      default: 5,
    },
    isUsed: {
      type: Boolean,
      default: false,
      index: true,
    },
    expiresAt: {
      type: Date,
      required: true,
      index: true,
    },
    lastSentAt: {
      type: Date,
      default: Date.now,
    },
    deviceMetadata: {
      deviceId: String,
      hashedDeviceId: String,
      deviceName: String,
      browser: String,
      os: String,
      ip: String,
      city: String,
      state: String,
      country: String,
    },
  },
  {
    timestamps: true,
  }
);

otpChallengeSchema.index({ user: 1, isUsed: 1, expiresAt: 1 });

export default mongoose.models.OTPChallenge ||
  mongoose.model("OTPChallenge", otpChallengeSchema);
