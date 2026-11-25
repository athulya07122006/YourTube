import mongoose from "mongoose";
import video from "../Modals/video.js";
import like from "../Modals/like.js";

/**
 * Toggle like on a video
 */
export const handlelike = async (req, res) => {
  const viewerId = req.user ? req.user._id : req.body?.userId;
  const { videoId } = req.params;

  if (!viewerId || !mongoose.Types.ObjectId.isValid(viewerId)) {
    return res.status(400).json({ message: "Valid user ID is required." });
  }

  if (!videoId || !mongoose.Types.ObjectId.isValid(videoId)) {
    return res.status(400).json({ message: "Valid video ID is required." });
  }

  try {
    const existingLike = await like.findOne({
      viewer: viewerId,
      videoid: videoId,
    });

    if (existingLike) {
      await like.findByIdAndDelete(existingLike._id);
      await video.findByIdAndUpdate(videoId, { $inc: { Like: -1 } });
      return res.status(200).json({ liked: false });
    } else {
      await like.create({ viewer: viewerId, videoid: videoId });
      await video.findByIdAndUpdate(videoId, { $inc: { Like: 1 } });
      return res.status(200).json({ liked: true });
    }
  } catch (error) {
    console.error("Like toggle error:", error);
    return res.status(500).json({ message: "Something went wrong toggling like." });
  }
};

/**
 * Get like status for current user on a video
 */
export const getlikestatus = async (req, res) => {
  const viewerId = req.user ? req.user._id : req.query.userId;
  const { videoId } = req.params;

  if (!viewerId || !mongoose.Types.ObjectId.isValid(viewerId)) {
    return res.status(200).json({ liked: false });
  }

  try {
    const existingLike = await like.findOne({
      viewer: viewerId,
      videoid: videoId,
    });
    return res.status(200).json({ liked: !!existingLike });
  } catch (error) {
    console.error("Error getting like status:", error);
    return res.status(500).json({ message: "Something went wrong." });
  }
};

/**
 * Get all liked videos for a user
 */
export const getallLikedVideo = async (req, res) => {
  const { userId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(userId)) {
    return res.status(400).json({ message: "Invalid user ID format." });
  }

  try {
    const likeVideo = await like
      .find({ viewer: userId })
      .populate({
        path: "videoid",
        model: "videofiles",
      })
      .sort({ createdAt: -1 })
      .exec();

    // Filter out any orphaned likes where video might have been deleted
    const validLikes = likeVideo.filter((item) => item.videoid !== null);
    return res.status(200).json(validLikes);
  } catch (error) {
    console.error("Get liked videos error:", error);
    return res.status(500).json({ message: "Something went wrong fetching liked videos." });
  }
};

/**
 * Explicit unlike endpoint (for liked videos list)
 */
export const unlikevideo = async (req, res) => {
  const viewerId = req.user ? req.user._id : req.body?.userId;
  const { videoId } = req.params;

  if (!viewerId || !mongoose.Types.ObjectId.isValid(viewerId)) {
    return res.status(400).json({ message: "Valid user ID is required." });
  }

  try {
    const existingLike = await like.findOne({
      viewer: viewerId,
      videoid: videoId,
    });

    if (existingLike) {
      await like.findByIdAndDelete(existingLike._id);
      await video.findByIdAndUpdate(videoId, { $inc: { Like: -1 } });
    }

    return res.status(200).json({ liked: false });
  } catch (error) {
    console.error("Unlike video error:", error);
    return res.status(500).json({ message: "Something went wrong unliking video." });
  }
};
