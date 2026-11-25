import mongoose from "mongoose";

const commentschema = new mongoose.Schema(
  {
    userid: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "user",
      required: [true, "User ID is required"],
      index: true,
    },
    videoid: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "videofiles",
      required: [true, "Video ID is required"],
      index: true,
    },
    commentbody: {
      type: String,
      required: [true, "Comment text is required"],
      trim: true,
      maxlength: [1000, "Comment cannot exceed 1000 characters"],
    },
    usercommented: {
      type: String,
      required: [true, "Commenter name is required"],
      trim: true,
    },
    userimage: {
      type: String,
      default: "https://github.com/shadcn.png",
    },
    commentedon: {
      type: Date,
      default: Date.now,
    },
    originalLanguage: {
      type: String,
      default: "en",
      index: true,
    },
    moderationStatus: {
      type: String,
      enum: ["visible", "pending", "flagged", "hidden", "removed"],
      default: "visible",
      index: true,
    },
    moderationFlags: {
      type: [String],
      default: [],
    },
    locationDisplayEnabled: {
      type: Boolean,
      default: false,
    },
    publicLocation: {
      type: String,
      trim: true,
      default: "",
    },
    translations: {
      type: Map,
      of: new mongoose.Schema(
        {
          text: { type: String, required: true },
          provider: { type: String, default: "auto" },
          translatedAt: { type: Date, default: Date.now },
        },
        { _id: false }
      ),
      default: {},
    },
    editedAt: {
      type: Date,
    },
    likesCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    dislikesCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    reportsCount: {
      type: Number,
      default: 0,
      min: 0,
      index: true,
    },
  },
  {
    timestamps: true,
  }
);

// Indexes for high performance querying
commentschema.index({ videoid: 1, moderationStatus: 1, createdAt: -1 });
commentschema.index({ moderationStatus: 1, reportsCount: -1, createdAt: -1 });

export default mongoose.models.comment || mongoose.model("comment", commentschema);
