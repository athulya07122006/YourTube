import mongoose from "mongoose";

const paymentSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "user",
      required: true,
      index: true,
    },
    plan: {
      type: String,
      enum: ["bronze", "silver", "gold"],
      required: true,
    },
    amount: {
      type: Number, // in paise (e.g. 1000 = ₹10)
      required: true,
    },
    currency: {
      type: String,
      default: "INR",
    },
    status: {
      type: String,
      enum: ["created", "paid", "failed", "refunded"],
      default: "created",
      index: true,
    },
    razorpayOrderId: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    razorpayPaymentId: {
      type: String,
      unique: true,
      sparse: true,
      index: true,
    },
    razorpaySignature: {
      type: String,
    },
    method: {
      type: String,
      default: "card",
    },
    invoiceNumber: {
      type: String,
      unique: true,
      sparse: true,
      index: true,
    },
    planStartedAt: {
      type: Date,
    },
    planExpiresAt: {
      type: Date,
    },
    paidAt: {
      type: Date,
    },
    recipientEmail: {
      type: String,
      trim: true,
      lowercase: true,
    },
    emailSent: {
      type: Boolean,
      default: false,
    },
    emailStatus: {
      type: String,
      enum: ["pending", "sent", "failed", "not_configured"],
      default: "pending",
    },
    emailSentAt: {
      type: Date,
    },
    emailMessageId: {
      type: String,
    },
    emailProviderResponse: {
      type: String,
    },
    emailError: {
      type: String,
    },
    failureReason: {
      type: String,
    },
  },
  {
    timestamps: true,
  }
);

paymentSchema.index({ user: 1, createdAt: -1 });

export default mongoose.models.payment || mongoose.model("payment", paymentSchema);
