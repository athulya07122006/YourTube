import mongoose from "mongoose";

const channelSubscriptionschema = new mongoose.Schema(
  {
    subscriberId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "user",
      required: [true, "Subscriber user ID is required"],
      index: true,
    },
    channelId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "user",
      required: [true, "Channel owner user ID is required"],
      index: true,
    },
    subscribedAt: {
      type: Date,
      default: Date.now,
      index: true,
    },
  },
  {
    timestamps: true,
  }
);

// Compound unique index prevents duplicate subscriptions between the same user and channel
channelSubscriptionschema.index({ subscriberId: 1, channelId: 1 }, { unique: true });
channelSubscriptionschema.index({ channelId: 1, subscribedAt: -1 });

export default mongoose.models.channelsubscription ||
  mongoose.model("channelsubscription", channelSubscriptionschema);
