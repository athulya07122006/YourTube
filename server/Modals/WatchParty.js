import mongoose from "mongoose";

const participantSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "user",
      required: true,
    },
    name: {
      type: String,
      default: "Participant",
    },
    image: {
      type: String,
      default: "https://github.com/shadcn.png",
    },
    role: {
      type: String,
      enum: ["host", "participant"],
      default: "participant",
    },
    joinedAt: {
      type: Date,
      default: Date.now,
    },
    leftAt: {
      type: Date,
      default: null,
    },
    isOnline: {
      type: Boolean,
      default: true,
    },
    socketId: {
      type: String,
      default: null,
    },
    audioEnabled: {
      type: Boolean,
      default: true,
    },
    videoEnabled: {
      type: Boolean,
      default: true,
    },
    handRaised: {
      type: Boolean,
      default: false,
    },
    handRaisedAt: {
      type: Date,
      default: null,
    },
  },
  { _id: false }
);

const watchPartySchema = new mongoose.Schema(
  {
    partyId: {
      type: String,
      required: true,
      unique: true,
      index: true,
      trim: true,
    },
    inviteCode: {
      type: String,
      required: true,
      unique: true,
      index: true,
      uppercase: true,
      trim: true,
    },
    title: {
      type: String,
      trim: true,
      default: "Watch Party",
    },
    host: {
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
    status: {
      type: String,
      enum: ["active", "ended"],
      default: "active",
      index: true,
    },
    participants: [participantSchema],
    playbackState: {
      isPlaying: {
        type: Boolean,
        default: false,
      },
      currentTime: {
        type: Number,
        default: 0,
      },
      lastUpdated: {
        type: Date,
        default: Date.now,
      },
      playbackRate: {
        type: Number,
        default: 1,
      },
    },
    activeScreenSharer: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "user",
      default: null,
    },
    isRecording: {
      type: Boolean,
      default: false,
    },
    recordedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "user",
      default: null,
    },
    endedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

watchPartySchema.index({ status: 1, createdAt: -1 });

export default mongoose.models.WatchParty ||
  mongoose.model("WatchParty", watchPartySchema);
