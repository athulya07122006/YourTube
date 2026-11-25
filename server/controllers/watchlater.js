import mongoose from "mongoose";
import watchlater from "../Modals/watchlater.js";

/**
 * Toggle watch later status for a video
 */
export const handlewatchlater = async (req, res) => {
  const viewerId = req.user ? req.user._id : req.body?.userId;
  const { videoId } = req.params;

  if (!viewerId || !mongoose.Types.ObjectId.isValid(viewerId)) {
    return res.status(400).json({ message: "Valid user ID is required." });
  }

  if (!videoId || !mongoose.Types.ObjectId.isValid(videoId)) {
    return res.status(400).json({ message: "Valid video ID is required." });
  }

  try {
    const existingWatchLater = await watchlater.findOne({
      viewer: viewerId,
      videoid: videoId,
    });

    if (existingWatchLater) {
      await watchlater.findByIdAndDelete(existingWatchLater._id);
      return res.status(200).json({ watchlater: false });
    } else {
      await watchlater.create({ viewer: viewerId, videoid: videoId });
      return res.status(200).json({ watchlater: true });
    }
  } catch (error) {
    console.error("Watch later toggle error:", error);
    return res.status(500).json({ message: "Something went wrong toggling watch later." });
  }
};

/**
 * Get watch later status for current user on a video
 */
export const getwatchlaterstatus = async (req, res) => {
  const viewerId = req.user ? req.user._id : req.query.userId;
  const { videoId } = req.params;

  if (!viewerId || !mongoose.Types.ObjectId.isValid(viewerId)) {
    return res.status(200).json({ watchlater: false });
  }

  try {
    const existing = await watchlater.findOne({
      viewer: viewerId,
      videoid: videoId,
    });
    return res.status(200).json({ watchlater: !!existing });
  } catch (error) {
    console.error("Error checking watch later status:", error);
    return res.status(500).json({ message: "Something went wrong." });
  }
};

/**
 * Get all watch later videos for a user
 */
export const getallwatchlater = async (req, res) => {
  const { userId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(userId)) {
    return res.status(400).json({ message: "Invalid user ID format." });
  }

  try {
    const watchLaterVideos = await watchlater
      .find({ viewer: userId })
      .populate({
        path: "videoid",
        model: "videofiles",
      })
      .sort({ createdAt: -1 })
      .exec();

    // Filter out any orphaned documents whose video was deleted
    const validVideos = watchLaterVideos.filter((item) => item.videoid !== null);
    return res.status(200).json(validVideos);
  } catch (error) {
    console.error("Get watch later error:", error);
    return res.status(500).json({ message: "Something went wrong fetching watch later." });
  }
};

/**
 * Remove a video from watch later
 */
export const deletewatchlater = async (req, res) => {
  const { id } = req.params; // Can be watchlater doc _id or videoId
  const viewerId = req.user ? req.user._id : req.body?.userId;

  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({ message: "Invalid ID format." });
  }

  try {
    // Try deleting by document _id first, then by videoid + viewer
    let deleted = await watchlater.findByIdAndDelete(id);
    if (!deleted && viewerId) {
      deleted = await watchlater.findOneAndDelete({ videoid: id, viewer: viewerId });
    }

    return res.status(200).json({ watchlater: false, success: true });
  } catch (error) {
    console.error("Delete watch later error:", error);
    return res.status(500).json({ message: "Something went wrong removing from watch later." });
  }
};
