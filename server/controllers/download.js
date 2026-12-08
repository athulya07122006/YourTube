import mongoose from "mongoose";
import jwt from "jsonwebtoken";
import fs from "fs";
import path from "path";
import Video from "../Modals/video.js";
import Download from "../Modals/download.js";
import DownloadQuota from "../Modals/downloadQuota.js";
import User from "../Modals/Auth.js";
import { validateVideoSignature } from "../filehelper/videoSignature.js";
import { streamDownload, isR2Configured } from "../services/storageService.js";
import {
  DOWNLOAD_LIMITS,
  getEffectivePlan,
  getPlanLimit,
  getIstDateString,
  getNextIstMidnight,
  getUtcDateString,
  getNextUtcMidnight,
} from "../config/plans.js";

const getDownloadTokenSecret = () => {
  const secret = process.env.DOWNLOAD_TOKEN_SECRET || process.env.JWT_SECRET;
  if (!secret) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("DOWNLOAD_TOKEN_SECRET must be defined in production environment.");
    }
    return "dev-download-token-secret-fallback";
  }
  return secret;
};

/**
 * GET /download/status
 * Returns current user's plan, daily limit, used count today, remaining downloads, and reset time.
 */
export const getDownloadStatus = async (req, res) => {
  try {
    if (!req.user) {
      return res.status(401).json({ message: "Authentication required." });
    }

    const effectivePlan = getEffectivePlan(req.user);
    const dailyLimit = getPlanLimit(effectivePlan);
    const todayDate = getIstDateString();

    const quota = await DownloadQuota.findOne({
      user: req.user._id,
      date: todayDate,
    });

    const usedToday = quota ? quota.count : 0;
    const remainingToday = Math.max(0, dailyLimit - usedToday);
    const resetsAt = getNextIstMidnight().toISOString();

    return res.status(200).json({
      plan: effectivePlan,
      dailyLimit,
      usedToday,
      remainingToday,
      resetsAt,
    });
  } catch (error) {
    console.error("getDownloadStatus error:", error);
    return res.status(500).json({ message: "Error retrieving download status." });
  }
};

/**
 * POST /download/:videoId
 * Validates daily quota atomically, creates download history record,
 * increments video downloadCount, and issues short-lived single-purpose download token.
 */
export const requestDownloadToken = async (req, res) => {
  try {
    if (!req.user) {
      return res.status(401).json({ message: "Authentication required to download videos." });
    }

    const { videoId } = req.params;
    if (!videoId || !mongoose.Types.ObjectId.isValid(videoId)) {
      return res.status(400).json({ message: "Invalid video ID format." });
    }

    // 1. Verify video exists and is not being deleted
    const video = await Video.findOne({ _id: videoId, status: { $ne: "deleting" } });
    if (!video) {
      return res.status(404).json({ message: "Video not found." });
    }

    const effectivePlan = getEffectivePlan(req.user);

    // Prevent downloading premium-only videos without required subscription
    if (video.isPremium && effectivePlan === "free") {
      return res.status(403).json({
        message: "A paid subscription plan (Bronze, Silver, or Gold) is required to download premium videos.",
        upgradeRequired: true,
      });
    }

    const limit = getPlanLimit(effectivePlan);
    const todayDate = getIstDateString();

    // 2. Atomic quota management to prevent concurrency race conditions:
    // Ensure document exists for (user, today)
    let quota = await DownloadQuota.findOne({
      user: req.user._id,
      date: todayDate,
    });

    if (!quota) {
      try {
        quota = await DownloadQuota.create({
          user: req.user._id,
          date: todayDate,
          count: 0,
        });
      } catch (err) {
        if (err.code === 11000) {
          quota = await DownloadQuota.findOne({
            user: req.user._id,
            date: todayDate,
          });
        } else {
          throw err;
        }
      }
    }

    // Atomically increment ONLY IF count < limit
    const updatedQuota = await DownloadQuota.findOneAndUpdate(
      { _id: quota._id, count: { $lt: limit } },
      { $inc: { count: 1 } },
      { new: true }
    );

    if (!updatedQuota) {
      // User has reached or exceeded their daily download allowance
      const currentQuota = await DownloadQuota.findById(quota._id);
      const usedToday = currentQuota ? currentQuota.count : limit;
      return res.status(429).json({
        message: "Daily download limit reached for your plan.",
        plan: effectivePlan,
        dailyLimit: limit,
        usedToday,
        remainingToday: 0,
        resetsAt: getNextIstMidnight().toISOString(),
        upgradeRequired: true,
      });
    }

    // NOTE: Re-downloading the same video still counts towards the daily quota limit per business rules.

    // 3. Persist download history record
    const downloadRecord = await Download.create({
      user: req.user._id,
      video: video._id,
      videoTitle: video.videotitle,
      videoChannel: video.videochanel,
      fileSize: video.filesize || null,
      planAtDownload: effectivePlan,
      downloadedAt: new Date(),
      downloadDate: todayDate,
      tokenConsumed: false,
    });

    // 4. Increment cumulative download count on video
    await Video.findByIdAndUpdate(video._id, { $inc: { downloadCount: 1 } });

    // 5. Generate short-lived signed JWT download token (60 seconds expiry)
    // Cryptographically bound to user ID, video ID, and download record ID
    const token = jwt.sign(
      {
        userId: req.user._id.toString(),
        videoId: video._id.toString(),
        downloadId: downloadRecord._id.toString(),
        purpose: "video-download",
      },
      getDownloadTokenSecret(),
      { expiresIn: "60s" }
    );

    const remainingToday = Math.max(0, limit - updatedQuota.count);

    return res.status(200).json({
      success: true,
      token,
      downloadUrl: `/download/file/${token}`,
      plan: effectivePlan,
      dailyLimit: limit,
      usedToday: updatedQuota.count,
      remainingToday,
      filename: video.filename,
    });
  } catch (error) {
    console.error("requestDownloadToken error:", error);
    return res.status(500).json({ message: "Failed to initiate video download." });
  }
};

/**
 * GET /download/file/:token
 * Validates download token and streams video file with attachment headers.
 */
export const streamDownloadFile = async (req, res) => {
  try {
    const { token } = req.params;
    if (!token) {
      return res.status(400).json({ message: "Download token is required." });
    }

    let decoded;
    try {
      decoded = jwt.verify(token, getDownloadTokenSecret());
    } catch (err) {
      if (err.name === "TokenExpiredError") {
        return res.status(410).json({
          message: "Download token has expired. Please request a new download.",
        });
      }
      return res.status(400).json({ message: "Invalid or malformed download token." });
    }

    if (
      decoded.purpose !== "video-download" ||
      !decoded.videoId ||
      !decoded.userId
    ) {
      return res.status(400).json({ message: "Invalid download token parameters." });
    }

    // Single-use token enforcement: atomically consume token on the specific download record
    if (decoded.downloadId) {
      const downloadRecord = await Download.findOneAndUpdate(
        {
          _id: decoded.downloadId,
          user: decoded.userId,
          tokenConsumed: false,
        },
        {
          $set: { tokenConsumed: true, consumedAt: new Date() },
        }
      );

      if (!downloadRecord) {
        return res.status(403).json({
          message: "Download token has already been used or is invalid. Please request a new download.",
        });
      }
    }

    const video = await Video.findOne({ _id: decoded.videoId, status: { $ne: "deleting" } });
    if (!video) {
      return res.status(404).json({ message: "Video not found." });
    }

    const sanitizedTitle = (video.videotitle || "video")
      .replace(/[^a-zA-Z0-9_\-\. ]/g, "_")
      .trim()
      .slice(0, 80);
    const ext = path.extname(video.filename) || path.extname(video.filepath || "") || ".mp4";
    const downloadFilename = `${sanitizedTitle}${ext}`;

    // Cloudflare R2 download support
    const isR2 = video.filepath?.startsWith("r2://") || video.storageType === "r2";
    if (isR2 && isR2Configured()) {
      return await streamDownload(req, res, video, downloadFilename);
    }

    // Locate video file on disk
    let filePath = video.filepath;
    if (!path.isAbsolute(filePath)) {
      filePath = path.resolve(filePath);
    }

    if (!fs.existsSync(filePath)) {
      const uploadDir = process.env.UPLOAD_DIR
        ? path.resolve(process.env.UPLOAD_DIR)
        : path.resolve("uploads");
      const fallbackUploads1 = path.resolve(uploadDir, video.filename);
      const fallbackUploads2 = path.resolve(uploadDir, path.basename(video.filepath));
      if (fs.existsSync(fallbackUploads1)) {
        filePath = fallbackUploads1;
      } else if (fs.existsSync(fallbackUploads2)) {
        filePath = fallbackUploads2;
      } else if (isR2Configured()) {
        return await streamDownload(req, res, video, downloadFilename);
      } else {
        return res.status(404).json({ message: "Video file not found on disk." });
      }
    }

    const stat = fs.statSync(filePath);
    if (stat.size === 0) {
      return res.status(422).json({ message: "Video file is invalid or corrupted (0 bytes)." });
    }

    const signatureCheck = validateVideoSignature(filePath);
    if (!signatureCheck.valid) {
      return res.status(422).json({ message: "Video file is invalid or corrupted." });
    }

    res.setHeader("Content-Disposition", `attachment; filename="${downloadFilename}"`);
    res.setHeader("Content-Type", signatureCheck.mimetype || video.filetype || "video/mp4");
    res.setHeader("Content-Length", stat.size);

    const stream = fs.createReadStream(filePath);
    stream.on("error", (streamErr) => {
      console.error("Stream error during video download:", streamErr);
      if (!res.headersSent) {
        res.status(500).json({ message: "Error reading video file stream." });
      }
    });

    stream.pipe(res);
  } catch (error) {
    console.error("streamDownloadFile error:", error);
    return res.status(500).json({ message: "Error processing video file download." });
  }
};

/**
 * GET /download/my
 * Returns paginated user download history.
 */
export const getMyDownloads = async (req, res) => {
  try {
    if (!req.user) {
      return res.status(401).json({ message: "Authentication required." });
    }

    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 20));
    const skip = (page - 1) * limit;

    const [downloads, total] = await Promise.all([
      Download.find({ user: req.user._id })
        .sort({ downloadedAt: -1 })
        .skip(skip)
        .limit(limit)
        .populate("video", "videotitle videochanel filesize filepath views Like downloadCount createdAt"),
      Download.countDocuments({ user: req.user._id }),
    ]);

    const effectivePlan = getEffectivePlan(req.user);
    const dailyLimit = getPlanLimit(effectivePlan);
    const todayDate = getIstDateString();
    const quota = await DownloadQuota.findOne({
      user: req.user._id,
      date: todayDate,
    });
    const usedToday = quota ? quota.count : 0;
    const remainingToday = Math.max(0, dailyLimit - usedToday);

    return res.status(200).json({
      downloads,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
      quotaStatus: {
        plan: effectivePlan,
        dailyLimit,
        usedToday,
        remainingToday,
        resetsAt: getNextIstMidnight().toISOString(),
      },
    });
  } catch (error) {
    console.error("getMyDownloads error:", error);
    return res.status(500).json({ message: "Failed to retrieve user download history." });
  }
};

/**
 * PATCH /download/plan
 * Dev/testing helper to update user plan and expiry.
 */
export const updateUserPlanDev = async (req, res) => {
  try {
    if (!req.user) {
      return res.status(401).json({ message: "Authentication required." });
    }

    const { plan, planExpiresAt, durationDays } = req.body;
    if (!plan || !DOWNLOAD_LIMITS[plan.toLowerCase()]) {
      return res.status(400).json({
        message: "Invalid plan. Valid options: free, bronze, silver, gold.",
      });
    }

    const targetPlan = plan.toLowerCase();
    let expiresAt = null;

    if (targetPlan !== "free") {
      if (planExpiresAt !== undefined) {
        expiresAt = planExpiresAt ? new Date(planExpiresAt) : null;
      } else {
        const days = durationDays || 30;
        expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
      }
    }

    const updatedUser = await User.findByIdAndUpdate(
      req.user._id,
      {
        $set: {
          plan: targetPlan,
          planExpiresAt: expiresAt,
        },
      },
      { new: true }
    );

    const effectivePlan = getEffectivePlan(updatedUser);
    const dailyLimit = getPlanLimit(effectivePlan);

    return res.status(200).json({
      message: "Plan updated successfully.",
      user: updatedUser,
      effectivePlan,
      dailyLimit,
    });
  } catch (error) {
    console.error("updateUserPlanDev error:", error);
    return res.status(500).json({ message: "Failed to update user plan." });
  }
};
