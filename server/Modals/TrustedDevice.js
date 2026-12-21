import mongoose from "mongoose";

const trustedDeviceSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "user",
      required: true,
      index: true,
    },
    hashedDeviceId: {
      type: String,
      required: true,
      index: true,
    },
    deviceName: {
      type: String,
      default: "Unknown Device",
    },
    browser: {
      type: String,
      default: "Unknown Browser",
    },
    os: {
      type: String,
      default: "Unknown OS",
    },
    ip: {
      type: String,
      default: null,
    },
    city: {
      type: String,
      default: null,
      index: true,
    },
    state: {
      type: String,
      default: null,
      index: true,
    },
    country: {
      type: String,
      default: "India",
    },
    otpVerified: {
      type: Boolean,
      default: false,
    },
    otpVerifiedAt: {
      type: Date,
      default: null,
    },
    locationVerified: {
      type: Boolean,
      default: false,
    },
    locationVerifiedAt: {
      type: Date,
      default: null,
    },
    isTrusted: {
      type: Boolean,
      default: false,
      index: true,
    },
    isRevoked: {
      type: Boolean,
      default: false,
      index: true,
    },
    revokedAt: {
      type: Date,
      default: null,
    },
    lastLoginAt: {
      type: Date,
      default: Date.now,
    },
  },
  {
    timestamps: true,
  }
);

trustedDeviceSchema.index({ user: 1, hashedDeviceId: 1 });
trustedDeviceSchema.index({ user: 1, isTrusted: 1, isRevoked: 1 });

export default mongoose.models.TrustedDevice ||
  mongoose.model("TrustedDevice", trustedDeviceSchema);
