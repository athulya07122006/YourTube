import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  DeleteObjectCommand,
} from "@aws-sdk/client-s3";
import fs from "fs";
import path from "path";
import os from "os";

/**
 * Checks whether Cloudflare R2 storage credentials are configured.
 */
export const isR2Configured = () => {
  return Boolean(
    process.env.STORAGE_DRIVER === "r2" ||
      ((process.env.R2_ACCOUNT_ID || process.env.R2_ENDPOINT) &&
        process.env.R2_ACCESS_KEY_ID &&
        process.env.R2_SECRET_ACCESS_KEY &&
        process.env.R2_BUCKET_NAME)
  );
};

/**
 * Returns current active storage driver: 'r2' | 'local'
 */
export const getStorageDriver = () => {
  return isR2Configured() ? "r2" : "local";
};

let s3ClientInstance = null;

/**
 * Initializes and returns an S3Client instance configured for Cloudflare R2.
 */
export const getR2Client = () => {
  if (!s3ClientInstance && isR2Configured()) {
    const endpoint =
      process.env.R2_ENDPOINT ||
      (process.env.R2_ACCOUNT_ID
        ? `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`
        : undefined);

    s3ClientInstance = new S3Client({
      region: "auto",
      endpoint,
      credentials: {
        accessKeyId: process.env.R2_ACCESS_KEY_ID,
        secretAccessKey: process.env.R2_SECRET_ACCESS_KEY,
      },
    });
  }
  return s3ClientInstance;
};

/**
 * Allows unit/integration tests to inject or reset a mock S3Client instance for R2.
 */
export const setR2ClientForTesting = (client = null) => {
  s3ClientInstance = client;
};

/**
 * Resolves local uploads directory based on environment.
 */
export const getUploadDirectory = () => {
  if (process.env.UPLOAD_DIR) {
    return path.resolve(process.env.UPLOAD_DIR);
  }
  if (process.env.NODE_ENV === "test") {
    return path.join(os.tmpdir(), "yourtube_test_uploads");
  }
  return path.resolve("uploads");
};

/**
 * Uploads a validated video file to the configured storage driver (R2 or Local).
 * Preserves local Multer file if in local mode; uploads to R2 and removes temp file if in R2 mode.
 */
export const uploadVideoFile = async ({ localFilePath, filename, mimetype, abortSignal }) => {
  const driver = getStorageDriver();

  if (driver === "r2") {
    if (abortSignal?.aborted) {
      const abortErr = new Error("Video upload cancelled before R2 transfer.");
      abortErr.name = "AbortError";
      abortErr.code = "ABORT_ERR";
      throw abortErr;
    }

    const client = getR2Client();
    const bucket = process.env.R2_BUCKET_NAME;
    const key = `videos/${filename}`;
    const fileStats = fs.statSync(localFilePath);
    const fileStream = fs.createReadStream(localFilePath);

    console.log(`[Storage] Uploading video to Cloudflare R2: bucket=${bucket}, key=${key}, size=${fileStats.size}`);

    try {
      await client.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: fileStream,
          ContentType: mimetype || "video/mp4",
          ContentLength: fileStats.size,
        }),
        abortSignal ? { abortSignal } : undefined
      );
    } finally {
      if (!fileStream.destroyed) {
        fileStream.destroy();
      }
    }

    console.log(`[Storage] ✅ Cloudflare R2 upload complete: ${key}`);

    // Safely remove local temporary file after confirmed upload to R2
    try {
      if (fs.existsSync(localFilePath)) {
        fs.unlinkSync(localFilePath);
      }
    } catch (cleanupErr) {
      console.warn("[Storage] Warning cleaning up local temp upload file:", cleanupErr.message);
    }

    return {
      storageType: "r2",
      storageKey: key,
      filepath: `r2://${key}`,
      filename,
      sizeBytes: fileStats.size,
    };
  }

  // Local storage mode:
  if (abortSignal?.aborted) {
    const abortErr = new Error("Video upload cancelled.");
    abortErr.name = "AbortError";
    abortErr.code = "ABORT_ERR";
    throw abortErr;
  }

  const fileStats = fs.statSync(localFilePath);
  const normalizedPath = `uploads/${filename}`;
  return {
    storageType: "local",
    storageKey: normalizedPath,
    filepath: normalizedPath,
    filename,
    sizeBytes: fileStats.size,
  };
};

/**
 * Safely deletes a newly uploaded object from Cloudflare R2 (used for rollback when DB save fails).
 */
export const deleteR2Object = async (key) => {
  if (!key || !isR2Configured()) {
    return false;
  }
  const client = getR2Client();
  const bucket = process.env.R2_BUCKET_NAME;
  if (!client || !bucket) {
    return false;
  }

  await client.send(
    new DeleteObjectCommand({
      Bucket: bucket,
      Key: key,
    })
  );
  return true;
};

/**
 * Returns true if an R2 / S3 error indicates the requested object key does not exist.
 */
export const isR2NotFoundError = (err) => {
  if (!err) return false;
  return (
    err.name === "NoSuchKey" ||
    err.name === "NotFound" ||
    err.Code === "NoSuchKey" ||
    err.$metadata?.httpStatusCode === 404
  );
};

/**
 * Infers a reliable video Content-Type from filename/key extension when missing or generic.
 */
const inferVideoMimeType = (keyOrPath, explicitType, r2ContentType) => {
  if (r2ContentType && r2ContentType !== "application/octet-stream") {
    return r2ContentType;
  }
  if (explicitType && explicitType !== "application/octet-stream") {
    return explicitType;
  }
  const ext = path.extname(String(keyOrPath || "")).toLowerCase();
  const mimeMap = {
    ".mp4": "video/mp4",
    ".m4v": "video/mp4",
    ".webm": "video/webm",
    ".mov": "video/quicktime",
    ".mkv": "video/x-matroska",
    ".avi": "video/x-msvideo",
    ".ogg": "video/ogg",
    ".ogv": "video/ogg",
  };
  return mimeMap[ext] || "video/mp4";
};

/**
 * Fetches an object from R2 and pipes it cleanly with Range/CORS/download headers.
 */
const streamR2Object = async ({ req, res, key, filetype, downloadFilename = null }) => {
  const client = getR2Client();
  const bucket = process.env.R2_BUCKET_NAME;
  if (!client || !bucket) {
    return res.status(503).json({ message: "Cloud video storage is not configured." });
  }

  const rangeHeader = !downloadFilename ? req.headers.range : undefined;
  const commandInput = {
    Bucket: bucket,
    Key: key,
    ...(rangeHeader ? { Range: rangeHeader } : {}),
  };

  try {
    const response = await client.send(new GetObjectCommand(commandInput));
    const contentType = inferVideoMimeType(key, filetype, response.ContentType);
    const bodyStream = response.Body;

    let streamHandled = false;
    const handleStreamError = (streamErr) => {
      if (streamHandled) return;
      streamHandled = true;
      console.error(
        `[Storage] R2 stream error (${streamErr?.name || "Unknown"}) for key=${key}: ${streamErr?.message || "Stream interrupted"}`
      );
      if (bodyStream && typeof bodyStream.destroy === "function" && !bodyStream.destroyed) {
        bodyStream.destroy();
      }
      if (!res.headersSent) {
        if (isR2NotFoundError(streamErr)) {
          res.status(404).json({ message: "Video file not found on disk or cloud storage." });
        } else {
          res.status(502).json({
            message: downloadFilename
              ? "Error downloading video from cloud storage."
              : "Error streaming video from cloud storage.",
          });
        }
        return;
      }
      if (typeof res.destroy === "function" && !res.destroyed) {
        res.destroy();
      } else if (typeof res.end === "function" && !res.writableEnded) {
        res.end();
      }
    };

    if (bodyStream && typeof bodyStream.on === "function") {
      bodyStream.on("error", handleStreamError);
    }

    if (typeof res.on === "function") {
      res.on("close", () => {
        if (bodyStream && typeof bodyStream.destroy === "function" && !bodyStream.destroyed) {
          bodyStream.destroy();
        }
      });
    }

    if (downloadFilename) {
      res.setHeader("Content-Disposition", `attachment; filename="${downloadFilename}"`);
      res.setHeader("Content-Type", contentType);
      if (response.ContentLength !== undefined) {
        res.setHeader("Content-Length", response.ContentLength);
      }
      return bodyStream.pipe(res);
    }

    const status = rangeHeader ? 206 : 200;
    res.status(status);
    res.setHeader("Accept-Ranges", "bytes");
    if (response.ContentRange) {
      res.setHeader("Content-Range", response.ContentRange);
    }
    if (response.ContentLength !== undefined) {
      res.setHeader("Content-Length", response.ContentLength);
    }
    res.setHeader("Content-Type", contentType);
    res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    res.setHeader("Access-Control-Allow-Origin", "*");

    return bodyStream.pipe(res);
  } catch (err) {
    if (isR2NotFoundError(err)) {
      if (!res.headersSent) {
        return res.status(404).json({ message: "Video file not found on disk or cloud storage." });
      }
      return;
    }
    if (err?.name === "InvalidRange" || err?.$metadata?.httpStatusCode === 416) {
      if (!res.headersSent) {
        return res.status(416).json({ message: "Requested byte range not satisfiable." });
      }
      return;
    }

    console.error(
      `[Storage] R2 error (${err?.name || "Unknown"}, status=${err?.$metadata?.httpStatusCode || "n/a"}) for key=${key}: ${err?.message}`
    );
    if (!res.headersSent) {
      return res.status(502).json({
        message: downloadFilename
          ? "Error downloading video from cloud storage."
          : "Error streaming video from cloud storage.",
      });
    }
  }
};

/**
 * Streams a video file supporting HTTP 206 Partial Content Range requests.
 * Transparently supports both Cloudflare R2 objects and local filesystem files.
 */
export const streamVideo = async (req, res, videoRecord) => {
  const rangeHeader = req.headers.range;
  const isR2 = videoRecord.filepath?.startsWith("r2://") || videoRecord.storageType === "r2";

  if (isR2 && isR2Configured()) {
    const key = videoRecord.storageKey || videoRecord.filepath?.replace("r2://", "");
    if (!key) {
      return res.status(404).json({ message: "Video file not found in cloud storage." });
    }
    return await streamR2Object({ req, res, key, filetype: videoRecord.filetype });
  }

  // Local streaming fallback:
  let filePath = videoRecord.filepath;
  if (!path.isAbsolute(filePath)) {
    filePath = path.resolve(filePath);
  }

  if (!fs.existsSync(filePath)) {
    const uploadDir = getUploadDirectory();
    const fallback1 = path.resolve(uploadDir, videoRecord.filename || path.basename(filePath));
    const fallback2 = path.resolve("uploads", path.basename(filePath));
    if (fs.existsSync(fallback1)) {
      filePath = fallback1;
    } else if (fs.existsSync(fallback2)) {
      filePath = fallback2;
    } else if (isR2Configured()) {
      const key = `videos/${videoRecord.filename || path.basename(filePath)}`;
      return await streamR2Object({ req, res, key, filetype: videoRecord.filetype });
    } else {
      return res.status(404).json({ message: "Video file not found on disk." });
    }
  }

  const stat = fs.statSync(filePath);
  const fileSize = stat.size;
  const contentType = inferVideoMimeType(filePath, videoRecord.filetype);

  if (rangeHeader) {
    const parts = rangeHeader.replace(/bytes=/, "").split("-");
    const start = parseInt(parts[0], 10);
    const end = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;

    if (start >= fileSize) {
      res.status(416).setHeader("Content-Range", `bytes */${fileSize}`);
      return res.end();
    }

    const chunksize = end - start + 1;
    const file = fs.createReadStream(filePath, { start, end });
    res.writeHead(206, {
      "Content-Range": `bytes ${start}-${end}/${fileSize}`,
      "Accept-Ranges": "bytes",
      "Content-Length": chunksize,
      "Content-Type": contentType,
      "Cross-Origin-Resource-Policy": "cross-origin",
      "Access-Control-Allow-Origin": "*",
    });
    return file.pipe(res);
  } else {
    res.writeHead(200, {
      "Content-Length": fileSize,
      "Content-Type": contentType,
      "Accept-Ranges": "bytes",
      "Cross-Origin-Resource-Policy": "cross-origin",
      "Access-Control-Allow-Origin": "*",
    });
    return fs.createReadStream(filePath).pipe(res);
  }
};

/**
 * Streams a video file for authorized download with Content-Disposition attachment.
 * Supports both Cloudflare R2 and local disk files.
 */
export const streamDownload = async (req, res, videoRecord, downloadFilename) => {
  const isR2 = videoRecord.filepath?.startsWith("r2://") || videoRecord.storageType === "r2";

  if (isR2 && isR2Configured()) {
    const key = videoRecord.storageKey || videoRecord.filepath?.replace("r2://", "");
    if (!key) {
      return res.status(404).json({ message: "Download file not found in cloud storage." });
    }
    return await streamR2Object({ req, res, key, filetype: videoRecord.filetype, downloadFilename });
  }

  // Local download fallback:
  let filePath = videoRecord.filepath;
  if (!path.isAbsolute(filePath)) {
    filePath = path.resolve(filePath);
  }

  if (!fs.existsSync(filePath)) {
    const uploadDir = getUploadDirectory();
    const fallback1 = path.resolve(uploadDir, videoRecord.filename || path.basename(filePath));
    const fallback2 = path.resolve("uploads", path.basename(filePath));
    if (fs.existsSync(fallback1)) {
      filePath = fallback1;
    } else if (fs.existsSync(fallback2)) {
      filePath = fallback2;
    } else if (isR2Configured()) {
      const key = `videos/${videoRecord.filename || path.basename(filePath)}`;
      return await streamR2Object({ req, res, key, filetype: videoRecord.filetype, downloadFilename });
    } else {
      return res.status(404).json({ message: "Video file not found on disk." });
    }
  }

  const stat = fs.statSync(filePath);
  res.setHeader("Content-Disposition", `attachment; filename="${downloadFilename}"`);
  res.setHeader("Content-Type", inferVideoMimeType(filePath, videoRecord.filetype));
  res.setHeader("Content-Length", stat.size);

  const stream = fs.createReadStream(filePath);
  stream.on("error", (err) => {
    console.error("[Storage] Stream error during video download:", err);
    if (!res.headersSent) {
      res.status(500).json({ message: "Error reading video file stream." });
    }
  });
  return stream.pipe(res);
};

/**
 * Validates that targetPath resolves strictly inside baseDir (anti-path-traversal guard).
 */
export const isPathInsideBase = (targetPath, baseDir) => {
  if (!targetPath || !baseDir) return false;
  if (String(targetPath).includes("\0")) return false;
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(targetPath);
  if (resolvedTarget === resolvedBase) return false;
  const relative = path.relative(resolvedBase, resolvedTarget);
  return Boolean(relative) && !relative.startsWith("..") && !path.isAbsolute(relative);
};

/**
 * Resolves only safe, strictly bounded local filesystem paths for a video record.
 * Rejects traversal payloads (e.g. "../", null bytes, or arbitrary absolute paths outside uploads).
 */
export const resolveSafeLocalVideoPaths = (videoRecord) => {
  const allowedBases = Array.from(
    new Set([path.resolve(getUploadDirectory()), path.resolve("uploads")])
  );
  const safePaths = new Set();
  let traversalBlocked = false;

  const tryAddCandidate = (candidatePath) => {
    if (!candidatePath || typeof candidatePath !== "string") return;
    if (candidatePath.includes("\0") || candidatePath.startsWith("r2://")) return;

    const normalized = candidatePath.replace(/\\/g, "/").trim();
    if (!normalized) return;

    // Explicit traversal segment check
    if (normalized.split("/").includes("..")) {
      traversalBlocked = true;
      return;
    }

    let matchedSafeBase = false;
    for (const baseDir of allowedBases) {
      // 1. Direct resolution check (if already relative/absolute inside baseDir)
      const directResolved = path.resolve(candidatePath);
      if (isPathInsideBase(directResolved, baseDir)) {
        safePaths.add(directResolved);
        matchedSafeBase = true;
      }

      // 2. Map stored "uploads/<filename>" paths into active upload directory (e.g. UPLOAD_DIR)
      if (/^uploads\/[^/]+$/i.test(normalized)) {
        const stripped = normalized.replace(/^uploads\//i, "");
        const mapped = path.resolve(baseDir, stripped);
        if (isPathInsideBase(mapped, baseDir)) {
          safePaths.add(mapped);
          matchedSafeBase = true;
        }
      }
    }

    if (!matchedSafeBase) {
      traversalBlocked = true;
    }
  };

  tryAddCandidate(videoRecord?.filepath);
  tryAddCandidate(videoRecord?.storageKey);

  // Validate filename separately: must be a plain basename with no directory separators
  if (videoRecord?.filename && typeof videoRecord.filename === "string") {
    const rawFilename = videoRecord.filename.trim();
    if (
      rawFilename &&
      !rawFilename.includes("\0") &&
      !rawFilename.includes("/") &&
      !rawFilename.includes("\\") &&
      !rawFilename.includes("..") &&
      path.basename(rawFilename) === rawFilename
    ) {
      for (const baseDir of allowedBases) {
        const joined = path.resolve(baseDir, rawFilename);
        if (isPathInsideBase(joined, baseDir)) {
          safePaths.add(joined);
        }
      }
    } else if (rawFilename) {
      traversalBlocked = true;
    }
  }

  return {
    safePaths: Array.from(safePaths),
    traversalBlocked,
  };
};

/**
 * Safely deletes a local video file from the uploads directory.
 * Missing files (ENOENT) are treated idempotently as already deleted.
 */
export const deleteLocalVideoFile = async (videoRecord) => {
  const { safePaths, traversalBlocked } = resolveSafeLocalVideoPaths(videoRecord);
  if (traversalBlocked && safePaths.length === 0) {
    console.warn(
      `[Storage] Blocked unsafe local file deletion path for video ${videoRecord?._id || "unknown"}.`
    );
  }

  let deletedCount = 0;
  for (const filePath of safePaths) {
    try {
      await fs.promises.unlink(filePath);
      deletedCount += 1;
    } catch (err) {
      if (err?.code === "ENOENT") {
        continue;
      }
      throw err;
    }
  }

  return {
    storageType: "local",
    deleted: deletedCount > 0,
    missing: deletedCount === 0,
    traversalBlocked,
  };
};

/**
 * Builds normalized shared-storage reference clauses so sibling video documents referencing
 * the same R2 key (with/without r2://) or local file (slash/backslash/filename) protect storage.
 */
export const buildSharedStorageReferenceClauses = (videoRecord) => {
  const clauses = [];
  if (!videoRecord) return clauses;

  const isR2 = Boolean(
    videoRecord.filepath?.startsWith("r2://") || videoRecord.storageType === "r2"
  );

  if (isR2) {
    const rawKeys = [
      videoRecord.storageKey,
      videoRecord.filepath?.replace(/^r2:\/\//i, ""),
    ]
      .map((val) =>
        typeof val === "string"
          ? val.replace(/\\/g, "/").replace(/^\/+/, "").trim()
          : ""
      )
      .filter(Boolean);

    const uniqueKeys = Array.from(new Set(rawKeys));
    for (const key of uniqueKeys) {
      clauses.push(
        { storageKey: key },
        { storageKey: `r2://${key}` },
        { filepath: `r2://${key}` },
        { filepath: key }
      );
    }
    return clauses;
  }

  // Local storage normalization (/ vs \, ./ prefix, and safe filename within local docs)
  const localCandidates = [videoRecord.storageKey, videoRecord.filepath]
    .map((val) =>
      typeof val === "string"
        ? val.replace(/\\/g, "/").replace(/^\.\//, "").trim()
        : ""
    )
    .filter((val) => Boolean(val) && !val.startsWith("r2://"));

  const localOr = [];
  for (const normPath of Array.from(new Set(localCandidates))) {
    const winPath = normPath.replace(/\//g, "\\");
    localOr.push(
      { storageKey: normPath },
      { storageKey: winPath },
      { filepath: normPath },
      { filepath: winPath }
    );
    const basename = path.posix.basename(normPath);
    if (basename && basename !== "." && basename !== "..") {
      localOr.push(
        { filepath: `uploads/${basename}` },
        { filepath: `uploads\\${basename}` },
        { storageKey: `uploads/${basename}` },
        { storageKey: `uploads\\${basename}` }
      );
    }
  }

  if (
    videoRecord.filename &&
    typeof videoRecord.filename === "string" &&
    !videoRecord.filename.includes("/") &&
    !videoRecord.filename.includes("\\") &&
    !videoRecord.filename.includes("..")
  ) {
    localOr.push({ filename: videoRecord.filename.trim() });
  }

  if (localOr.length > 0) {
    clauses.push({
      $and: [
        { storageType: { $ne: "r2" } },
        { filepath: { $not: /^r2:\/\//i } },
        { $or: localOr },
      ],
    });
  }

  return clauses;
};

/**
 * Deletes the underlying media object for a video (Cloudflare R2 or Local disk).
 * Treats already-missing objects (NoSuchKey / NotFound / ENOENT) as non-fatal.
 */
export const deleteVideoStorageObject = async (videoRecord) => {
  if (!videoRecord) {
    return { deleted: false, missing: true };
  }

  const isR2 = Boolean(
    videoRecord.filepath?.startsWith("r2://") || videoRecord.storageType === "r2"
  );

  if (isR2) {
    const rawKey = videoRecord.storageKey || videoRecord.filepath?.replace(/^r2:\/\//, "");
    const key = typeof rawKey === "string" ? rawKey.trim() : "";

    if (!key || key.includes("..") || key.startsWith("/")) {
      return { storageType: "r2", deleted: false, missing: true };
    }

    if (!isR2Configured()) {
      if (process.env.STORAGE_DRIVER === "r2") {
        throw new Error("Cloudflare R2 storage is not configured.");
      }
      return { storageType: "r2", deleted: false, missing: true };
    }

    try {
      const deleted = await deleteR2Object(key);
      return { storageType: "r2", key, deleted: Boolean(deleted), missing: !deleted };
    } catch (err) {
      if (isR2NotFoundError(err)) {
        return { storageType: "r2", key, deleted: false, missing: true };
      }
      throw err;
    }
  }

  return await deleteLocalVideoFile(videoRecord);
};

export default {
  isR2Configured,
  isR2NotFoundError,
  getStorageDriver,
  getR2Client,
  setR2ClientForTesting,
  getUploadDirectory,
  uploadVideoFile,
  deleteR2Object,
  deleteLocalVideoFile,
  deleteVideoStorageObject,
  buildSharedStorageReferenceClauses,
  isPathInsideBase,
  resolveSafeLocalVideoPaths,
  streamVideo,
  streamDownload,
};
