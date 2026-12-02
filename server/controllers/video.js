import mongoose from "mongoose";
import fs from "fs";
import path from "path";
import { execFile } from "child_process";
import { promisify } from "util";
import video from "../Modals/video.js";
import WatchTime from "../Modals/watchTime.js";
import { validateVideoSignature } from "../filehelper/videoSignature.js";
import { PLANS, getEffectivePlan } from "../config/plans.js";
import { uploadVideoFile, deleteR2Object, getStorageDriver, streamVideo } from "../services/storageService.js";

const execFileAsync = promisify(execFile);

const isAbortError = (err) => {
  return Boolean(
    err &&
      (err.name === "AbortError" ||
        err.code === "ABORT_ERR" ||
        err.code === "ERR_CANCELED")
  );
};

/**
 * Optionally remux MP4/MOV videos asynchronously with moov atom at beginning (faststart)
 * if ffmpeg is available on the system, without blocking the Node.js event loop.
 */
export const tryRemuxFaststart = async (
  filePath,
  { ffmpegBin = "ffmpeg", timeoutMs = 30000, signal } = {}
) => {
  const tempOut = filePath + ".faststart.mp4";
  try {
    if (signal?.aborted) {
      return filePath;
    }

    const ext = path.extname(filePath).toLowerCase();
    if (ext !== ".mp4" && ext !== ".mov") return filePath;

    // Check if ffmpeg is installed asynchronously
    await execFileAsync(ffmpegBin, ["-version"], {
      timeout: Math.min(timeoutMs, 5000),
      ...(signal ? { signal } : {}),
    });

    if (signal?.aborted) {
      return filePath;
    }

    await execFileAsync(
      ffmpegBin,
      ["-y", "-i", filePath, "-c", "copy", "-movflags", "+faststart", tempOut],
      {
        timeout: timeoutMs,
        ...(signal ? { signal } : {}),
      }
    );

    if (!signal?.aborted && fs.existsSync(tempOut) && fs.statSync(tempOut).size > 0) {
      await fs.promises.unlink(filePath);
      await fs.promises.rename(tempOut, filePath);
    } else if (fs.existsSync(tempOut)) {
      await fs.promises.unlink(tempOut);
    }
  } catch (err) {
    // If ffmpeg is unavailable, cancelled, times out, or fails, clean up partial output and keep original file
    try {
      if (fs.existsSync(tempOut)) {
        await fs.promises.unlink(tempOut);
      }
    } catch {}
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

  const cancelController = new AbortController();
  // NOTE: IncomingMessage.destroyed becomes true once Multer finishes reading EOF (req.complete === true),
  // so only treat pre-completion aborts or already-closed response sockets as client cancellation.
  let clientCancelled = Boolean(
    req.aborted || (req.complete === false && req.destroyed) || res.closed
  );
  let responseCompleted = false;

  if (clientCancelled) {
    cancelController.abort();
  }

  const handleRequestAborted = () => {
    if (!responseCompleted) {
      clientCancelled = true;
      cancelController.abort();
    }
  };

  const handleResponseClose = () => {
    if (!responseCompleted && !res.writableFinished) {
      clientCancelled = true;
      cancelController.abort();
    }
  };

  if (typeof req.on === "function") {
    req.on("aborted", handleRequestAborted);
  }
  if (typeof res.on === "function") {
    res.on("close", handleResponseClose);
  }

  const isUploadCancelled = () => clientCancelled || cancelController.signal.aborted;

  const removeTempFile = () => {
    try {
      if (req.file?.path && fs.existsSync(req.file.path)) {
        fs.unlinkSync(req.file.path);
      }
    } catch (unlinkErr) {
      console.error("Failed to clean up temp upload file:", unlinkErr);
    }
  };

  const cleanupUnreferencedR2Object = async (candidateKey, candidateFilepath) => {
    if (!candidateKey || getStorageDriver() !== "r2") return;
    try {
      const existingRecord = await video.exists({
        $or: [
          { storageKey: candidateKey },
          ...(candidateFilepath ? [{ filepath: candidateFilepath }] : []),
        ],
      });
      if (!existingRecord) {
        await deleteR2Object(candidateKey);
      }
    } catch (cleanupErr) {
      console.error(
        `Failed to clean up newly uploaded R2 object (${candidateKey}):`,
        cleanupErr
      );
    }
  };

  let storageResult = null;
  let candidateR2Key = null;
  let candidateR2Filepath = null;
  let r2TransferAttempted = false;

  try {
    if (isUploadCancelled()) {
      removeTempFile();
      return !res.headersSent
        ? res.status(499).json({ message: "Upload cancelled by client." })
        : undefined;
    }

    // 1. HARDEN UPLOADS: Validate real video container signature (magic bytes)
    const signatureCheck = validateVideoSignature(req.file.path);
    if (!signatureCheck.valid) {
      removeTempFile();
      return res.status(400).json({
        message: signatureCheck.error || "Invalid video file signature. Uploaded file is corrupted or not a valid video format.",
      });
    }

    const { videotitle, videochanel } = req.body;
    if (!videotitle || !videotitle.trim()) {
      removeTempFile();
      return res.status(400).json({ message: "Video title is required." });
    }

    // Derive uploader strictly from verified auth token - NEVER trust client request body
    if (!req.user || !req.user._id) {
      removeTempFile();
      return res.status(401).json({ message: "Authentication required to upload videos." });
    }

    // 2. Optional: non-blocking faststart remux for fast playback streaming
    await tryRemuxFaststart(req.file.path, { signal: cancelController.signal });

    if (isUploadCancelled()) {
      removeTempFile();
      return !res.headersSent
        ? res.status(499).json({ message: "Upload cancelled by client." })
        : undefined;
    }

    const uploaderId = req.user._id;
    const channelName = (req.user && req.user.channelname) || videochanel || "My Channel";
    const isPremium = req.body.isPremium === "true" || req.body.isPremium === true;
    const filename = path.basename(req.file.path);

    if (getStorageDriver() === "r2") {
      candidateR2Key = `videos/${filename}`;
      candidateR2Filepath = `r2://${candidateR2Key}`;
      r2TransferAttempted = true;
    }

    storageResult = await uploadVideoFile({
      localFilePath: req.file.path,
      filename,
      mimetype: signatureCheck.mimetype || req.file.mimetype || "video/mp4",
      abortSignal: cancelController.signal,
    });

    if (isUploadCancelled()) {
      removeTempFile();
      if (storageResult?.storageType === "r2") {
        await cleanupUnreferencedR2Object(storageResult.storageKey, storageResult.filepath);
      }
      return !res.headersSent
        ? res.status(499).json({ message: "Upload cancelled by client." })
        : undefined;
    }

    const newVideo = new video({
      videotitle: videotitle.trim(),
      filename: storageResult.filename,
      filepath: storageResult.filepath,
      storageType: storageResult.storageType,
      storageKey: storageResult.storageKey,
      filetype: signatureCheck.mimetype || req.file.mimetype || "video/mp4",
      filesize: `${(storageResult.sizeBytes / (1024 * 1024)).toFixed(2)}MB`,
      videochanel: channelName,
      uploader: uploaderId,
      isPremium,
    });

    await newVideo.save();
    responseCompleted = true;
    return res.status(201).json({
      message: "file uploaded successfully",
      video: newVideo,
    });
  } catch (error) {
    const cancelled = isUploadCancelled() || isAbortError(error);
    if (!cancelled) {
      console.error("Video upload error:", error);
    }

    removeTempFile();

    if (storageResult?.storageType === "r2" && storageResult?.storageKey) {
      await cleanupUnreferencedR2Object(storageResult.storageKey, storageResult.filepath);
    } else if (cancelled && r2TransferAttempted && candidateR2Key) {
      await cleanupUnreferencedR2Object(candidateR2Key, candidateR2Filepath);
    }

    if (res.headersSent) {
      return;
    }

    if (cancelled) {
      return res.status(499).json({ message: "Upload cancelled by client." });
    }

    return res.status(500).json({ message: "Something went wrong during video upload." });
  } finally {
    if (typeof req.off === "function") {
      req.off("aborted", handleRequestAborted);
    } else if (typeof req.removeListener === "function") {
      req.removeListener("aborted", handleRequestAborted);
    }
    if (typeof res.off === "function") {
      res.off("close", handleResponseClose);
    } else if (typeof res.removeListener === "function") {
      res.removeListener("close", handleResponseClose);
    }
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

/**
 * Stream a video by its ID with HTTP 206 Partial Content support (R2 or Local)
 */
export const streamVideoById = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: "Invalid video ID." });
    }

    const videoRecord = await video.findById(id);
    if (!videoRecord) {
      return res.status(404).json({ message: "Video not found." });
    }

    return await streamVideo(req, res, videoRecord);
  } catch (error) {
    console.error("streamVideoById error:", error);
    if (!res.headersSent) {
      return res.status(500).json({ message: "Error streaming video." });
    }
  }
};

/**
 * Stream a video by storage key (for direct R2 key streaming)
 */
export const streamVideoByKey = async (req, res) => {
  try {
    const key = decodeURIComponent(req.params.key);
    return await streamVideo(req, res, {
      storageType: "r2",
      storageKey: key,
      filepath: `r2://${key}`,
      filetype: "video/mp4",
    });
  } catch (error) {
    console.error("streamVideoByKey error:", error);
    if (!res.headersSent) {
      return res.status(500).json({ message: "Error streaming video by key." });
    }
  }
};
