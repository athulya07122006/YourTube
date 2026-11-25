import mongoose from "mongoose";

const watchPartyMessageSchema = new mongoose.Schema(
  {
    party: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "WatchParty",
      required: true,
      index: true,
    },
    partyId: {
      type: String,
      required: true,
      index: true,
    },
    sender: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "user",
      required: true,
      index: true,
    },
    senderName: {
      type: String,
      default: "User",
      trim: true,
    },
    senderImage: {
      type: String,
      default: "https://github.com/shadcn.png",
    },
    message: {
      type: String,
      required: [true, "Message content is required"],
      trim: true,
      maxlength: 1000,
    },
    type: {
      type: String,
      enum: ["user", "system"],
      default: "user",
    },
  },
  {
    timestamps: true,
  }
);

watchPartyMessageSchema.index({ partyId: 1, createdAt: 1 });

export default mongoose.models.WatchPartyMessage ||
  mongoose.model("WatchPartyMessage", watchPartyMessageSchema);
