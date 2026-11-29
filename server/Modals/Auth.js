import mongoose from "mongoose";

const userschema = new mongoose.Schema(
  {
    email: {
      type: String,
      required: [true, "Email is required"],
      unique: true,
      trim: true,
      lowercase: true,
      index: true,
    },
    name: {
      type: String,
      trim: true,
    },
    channelname: {
      type: String,
      trim: true,
    },
    description: {
      type: String,
      trim: true,
    },
    image: {
      type: String,
      default: "https://github.com/shadcn.png",
    },
    firebaseUid: {
      type: String,
      sparse: true,
      index: true,
    },
    role: {
      type: String,
      enum: ["user", "moderator", "admin"],
      default: "user",
      index: true,
    },
    isModerator: {
      type: Boolean,
      default: false,
      index: true,
    },
    joinedon: {
      type: Date,
      default: Date.now,
    },
    plan: {
      type: String,
      enum: ["free", "bronze", "silver", "gold"],
      default: "free",
      index: true,
    },
    planStartedAt: {
      type: Date,
      default: null,
    },
    planExpiresAt: {
      type: Date,
      default: null,
    },
    themePreference: {
      type: String,
      enum: ["auto", "light", "dark"],
      default: "auto",
      index: true,
    },
    resolvedTheme: {
      type: String,
      enum: ["light", "dark"],
      default: "dark",
    },
    phoneNumber: {
      type: String,
      trim: true,
      default: null,
    },
    subscriberCount: {
      type: Number,
      default: 0,
      min: 0,
    },
  },
  {
    timestamps: true,
  }
);

export default mongoose.models.user || mongoose.model("user", userschema);
