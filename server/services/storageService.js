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

export default {
  isR2Configured,
  isR2NotFoundError,
  getStorageDriver,
  getR2Client,
  getUploadDirectory,
  uploadVideoFile,
  deleteR2Object,
  streamVideo,
  streamDownload,
};
