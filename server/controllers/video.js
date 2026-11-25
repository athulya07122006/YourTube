import mongoose from "mongoose";
import fs from "fs";
import path from "path";
import { execSync } from "child_process";
import video from "../Modals/video.js";
import WatchTime from "../Modals/watchTime.js";
import { validateVideoSignature } from "../filehelper/videoSignature.js";
import { PLANS, getEffectivePlan } from "../config/plans.js";

/**
 * Optionally remux MP4 videos with moov atom at beginning (faststart)
 * if ffmpeg is available on the system.
 */
const tryRemuxFaststart = (filePath) => {
  try {
    const ext = path.extname(filePath).toLowerCase();
    if (ext !== ".mp4" && ext !== ".mov") return filePath;

    // Check if ffmpeg is installed
    execSync("ffmpeg -version", { stdio: "ignore" });

    const tempOut = filePath + ".faststart.mp4";
    execSync(`ffmpeg -y -i "${filePath}" -c copy -movflags +faststart "${tempOut}"`, {
      stdio: "ignore",
    });

    if (fs.existsSync(tempOut) && fs.statSync(tempOut).size > 0) {
      fs.unlinkSync(filePath);
      fs.renameSync(tempOut, filePath);
    }
  } catch {
    // If ffmpeg is unavailable or remux fails, proceed with original file
  }
  return filePath;
};

/**
 * Upload a new video
 * Stores file on disk via Multer, validates signature, saves metadata in MongoDB.
 */
export const uploadvideo = async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ message: "Please upload a valid video file (MP4, WebM, MOV, AVI)." });
  }

  // 1. HARDEN UPLOADS: Validate real video container signature (magic bytes)
  const signatureCheck = validateVideoSignature(req.file.path);
  if (!signatureCheck.valid) {
    // Immediately delete the invalid/fake file from disk
    try {
      if (fs.existsSync(req.file.path)) {
        fs.unlinkSync(req.file.path);
      }
    } catch (unlinkErr) {
      console.error("Error deleting invalid uploaded file:", unlinkErr);
    }
    return res.status(400).json({
      message: signatureCheck.error || "Invalid video file signature. Uploaded file is corrupted or not a valid video format.",
    });
  }

  // 2. Optional: faststart remux for fast playback streaming
  tryRemuxFaststart(req.file.path);

  const { videotitle, videochanel } = req.body;
  if (!videotitle || !videotitle.trim()) {
    try {
      fs.unlinkSync(req.file.path);
    } catch {}
    return res.status(400).json({ message: "Video title is required." });
  }

  // Derive uploader from verified auth token when available
  const uploaderId = req.user ? req.user._id : req.body.uploader;
  if (!uploaderId || !mongoose.Types.ObjectId.isValid(uploaderId)) {
    try {
      fs.unlinkSync(req.file.path);
    } catch {}
    return res.status(400).json({ message: "Valid uploader ID is required." });
  }

  const channelName = (req.user && req.user.channelname) || videochanel || "My Channel";
  const isPremium = req.body.isPremium === "true" || req.body.isPremium === true;

  // Normalize path with forward slashes for cross-platform web URL compatibility
  // In server/index.js, /uploads serves express.static(UPLOAD_DIR).
  // Store relative path "uploads/<filename>" or normalized path.
  const filename = path.basename(req.file.path);
  const normalizedFilePath = `uploads/${filename}`;

  try {
    const fileStats = fs.statSync(req.file.path);
    const newVideo = new video({
      videotitle: videotitle.trim(),
      filename: filename,
      filepath: normalizedFilePath,
      filetype: signatureCheck.mimetype || req.file.mimetype || "video/mp4",
      filesize: `${(fileStats.size / (1024 * 1024)).toFixed(2)}MB`,
      videochanel: channelName,
      uploader: uploaderId,
      isPremium,
    });

    await newVideo.save();
    return res.status(201).json({
      message: "file uploaded successfully",
      video: newVideo,
    });
  } catch (error) {
    console.error("Video upload error:", error);
    try {
      fs.unlinkSync(req.file.path);
    } catch {}
    return res.status(500).json({ message: "Something went wrong during video upload." });
  }
};

/**
 * Get all videos (sorted descending by creation date)
 */
export const getallvideo = async (req, res) => {
  try {
    const files = await video.find().sort({ createdAt: -1 });
    return res.status(200).json(files);
  } catch (error) {
    console.error("Get all videos error:", error);
    return res.status(500).json({ message: "Something went wrong fetching videos." });
  }
};

/**
 * Get single video by ID
 */
export const getvideobyid = async (req, res) => {
  const { id } = req.params;
  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({ message: "Invalid video ID format." });
  }

  try {
    const singleVideo = await video.findById(id).populate("uploader", "name channelname image");
    if (!singleVideo) {
      return res.status(404).json({ message: "Video not found." });
    }
    return res.status(200).json(singleVideo);
  } catch (error) {
    console.error("Get video by ID error:", error);
    return res.status(500).json({ message: "Something went wrong fetching video." });
  }
};

/**
 * Get videos uploaded by a specific channel / user
 */
export const getchannelvideos = async (req, res) => {
  const { channelId } = req.params;
  if (!mongoose.Types.ObjectId.isValid(channelId)) {
    return res.status(400).json({ message: "Invalid channel ID format." });
  }

  try {
    const channelVideos = await video.find({ uploader: channelId }).sort({ createdAt: -1 });
    return res.status(200).json(channelVideos);
  } catch (error) {
    console.error("Get channel videos error:", error);
    return res.status(500).json({ message: "Something went wrong fetching channel videos." });
  }
};

/**
 * Search videos by keyword query in title or channel
 */
export const searchvideo = async (req, res) => {
  const { q } = req.query;
  if (!q || !q.trim()) {
    return res.status(200).json([]);
  }

  try {
    const searchQuery = q.trim();
    const results = await video
      .find({
        $or: [
          { videotitle: { $regex: searchQuery, $options: "i" } },
          { videochanel: { $regex: searchQuery, $options: "i" } },
        ],
      })
      .sort({ createdAt: -1 });

    return res.status(200).json(results);
  } catch (error) {
    console.error("Search video error:", error);
    return res.status(500).json({ message: "Something went wrong during video search." });
  }
};

/**
 * POST /video/:id/watch-heartbeat
 * Tracks watch time per user per video on premium videos.
 * Server-side accounting enforces plan limits (5m Free, 7m Bronze, 10m Silver, Unlimited Gold).
 */
export const recordWatchHeartbeat = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: "Invalid video ID format." });
    }

    const targetVideo = await video.findById(id);
    if (!targetVideo) {
      return res.status(404).json({ message: "Video not found." });
    }

    // Non-premium videos play fully for everyone without limits
    if (!targetVideo.isPremium) {
      return res.status(200).json({
        allowed: true,
        isPremium: false,
        message: "Standard video, full playback allowed.",
      });
    }

    // Determine viewer's effective plan
    const effectivePlan = getEffectivePlan(req.user);
    const limitMinutes = PLANS[effectivePlan]?.watchLimitMinutes;

    // Gold plan has unlimited watch time
    if (limitMinutes === null || limitMinutes === undefined) {
      return res.status(200).json({
        allowed: true,
        isPremium: true,
        limitSeconds: null,
        watchedSeconds: 0,
        plan: "gold",
      });
    }

    const limitSeconds = limitMinutes * 60;
    const deltaSeconds = Math.min(30, Math.max(1, parseInt(req.body.seconds, 10) || 10));

    // Guest / unauthenticated viewers get free limit (5 minutes = 300 seconds)
    if (!req.user) {
      const clientWatched = parseInt(req.body.watchedSeconds, 10) || 0;
      const newWatched = clientWatched + deltaSeconds;
      const allowed = newWatched <= limitSeconds;
      return res.status(200).json({
        allowed,
        isPremium: true,
        limitSeconds,
        watchedSeconds: newWatched,
        remainingSeconds: Math.max(0, limitSeconds - newWatched),
        plan: "free",
        requiresLogin: !allowed,
      });
    }

    // NOTE: Client-side playback restrictions can be bypassed by modifying frontend state;
    // server-side heartbeat tracking in the WatchTime collection is the authoritative security control.
    const watchRecord = await WatchTime.findOneAndUpdate(
      { user: req.user._id, video: targetVideo._id },
      {
        $inc: { watchedSeconds: deltaSeconds },
        $set: { lastWatchedAt: new Date() },
      },
      { new: true, upsert: true }
    );

    const allowed = watchRecord.watchedSeconds <= limitSeconds;

    return res.status(200).json({
      allowed,
      isPremium: true,
      limitSeconds,
      watchedSeconds: watchRecord.watchedSeconds,
      remainingSeconds: Math.max(0, limitSeconds - watchRecord.watchedSeconds),
      plan: effectivePlan,
    });
  } catch (error) {
    console.error("recordWatchHeartbeat error:", error);
    return res.status(500).json({ message: "Error recording watch heartbeat." });
  }
};
