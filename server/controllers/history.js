import mongoose from "mongoose";
import video from "../Modals/video.js";
import history from "../Modals/history.js";

/**
 * Record video watch history and increment view count
 */
export const handlehistory = async (req, res) => {
  const viewerId = req.user ? req.user._id : req.body?.userId;
  const { videoId } = req.params;

  if (!videoId || !mongoose.Types.ObjectId.isValid(videoId)) {
    return res.status(400).json({ message: "Valid video ID is required." });
  }

  try {
    if (viewerId && mongoose.Types.ObjectId.isValid(viewerId)) {
      // Create new history entry or update existing watched time
      await history.create({ viewer: viewerId, videoid: videoId, watchedon: new Date() });
    }

    const updatedVideo = await video.findByIdAndUpdate(
      videoId,
      { $inc: { views: 1 } },
      { new: true }
    );

    return res.status(200).json({
      history: true,
      views: updatedVideo ? updatedVideo.views : 1,
    });
  } catch (error) {
    console.error("History recording error:", error);
    return res.status(500).json({ message: "Something went wrong recording history." });
  }
};

/**
 * Handle view count increment for unauthenticated / guest viewers
 * CRITICAL FIX: Always sends a response so requests do not hang!
 */
export const handleview = async (req, res) => {
  const { videoId } = req.params;

  if (!videoId || !mongoose.Types.ObjectId.isValid(videoId)) {
    return res.status(400).json({ message: "Valid video ID is required." });
  }

  try {
    const updatedVideo = await video.findByIdAndUpdate(
      videoId,
      { $inc: { views: 1 } },
      { new: true }
    );

    return res.status(200).json({
      views: true,
      count: updatedVideo ? updatedVideo.views : 1,
    });
  } catch (error) {
    console.error("View increment error:", error);
    return res.status(500).json({ message: "Something went wrong incrementing views." });
  }
};

/**
 * Get all history videos for a user
 */
export const getallhistoryVideo = async (req, res) => {
  const { userId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(userId)) {
    return res.status(400).json({ message: "Invalid user ID format." });
  }

  try {
    const historyVideos = await history
      .find({ viewer: userId })
      .populate({
        path: "videoid",
        model: "videofiles",
      })
      .sort({ watchedon: -1, createdAt: -1 })
      .exec();

    // Filter out deleted/orphaned video records
    const validHistory = historyVideos.filter((item) => item.videoid !== null);
    return res.status(200).json(validHistory);
  } catch (error) {
    console.error("Get history error:", error);
    return res.status(500).json({ message: "Something went wrong fetching history." });
  }
};

/**
 * Delete a specific history entry
 */
export const deletehistory = async (req, res) => {
  const { id } = req.params; // history record ID or videoId
  const viewerId = req.user ? req.user._id : req.body?.userId;

  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({ message: "Invalid ID format." });
  }

  try {
    let deleted = await history.findByIdAndDelete(id);
    if (!deleted && viewerId) {
      deleted = await history.findOneAndDelete({ videoid: id, viewer: viewerId });
    }

    return res.status(200).json({ history: false, success: true });
  } catch (error) {
    console.error("Delete history item error:", error);
    return res.status(500).json({ message: "Something went wrong deleting history." });
  }
};

/**
 * Clear all watch history for a user
 */
export const clearallhistory = async (req, res) => {
  const viewerId = req.user ? req.user._id : req.params.userId;

  if (!viewerId || !mongoose.Types.ObjectId.isValid(viewerId)) {
    return res.status(400).json({ message: "Valid user ID is required." });
  }

  try {
    await history.deleteMany({ viewer: viewerId });
    return res.status(200).json({ message: "Watch history cleared successfully.", success: true });
  } catch (error) {
    console.error("Clear history error:", error);
    return res.status(500).json({ message: "Something went wrong clearing history." });
  }
};
