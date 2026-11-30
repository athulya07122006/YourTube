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
export const uploadVideoFile = async ({ localFilePath, filename, mimetype }) => {
  const driver = getStorageDriver();

  if (driver === "r2") {
    const client = getR2Client();
    const bucket = process.env.R2_BUCKET_NAME;
    const key = `videos/${filename}`;
    const fileStats = fs.statSync(localFilePath);
    const fileStream = fs.createReadStream(localFilePath);

    console.log(`[Storage] Uploading video to Cloudflare R2: bucket=${bucket}, key=${key}, size=${fileStats.size}`);

    await client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: fileStream,
        ContentType: mimetype || "video/mp4",
        ContentLength: fileStats.size,
      })
    );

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
 * Streams a video file supporting HTTP 206 Partial Content Range requests.
 * Transparently supports both Cloudflare R2 objects and local filesystem files.
 */
export const streamVideo = async (req, res, videoRecord) => {
  const rangeHeader = req.headers.range;
  const isR2 = videoRecord.filepath?.startsWith("r2://") || videoRecord.storageType === "r2";

  if (isR2 && isR2Configured()) {
    try {
      const client = getR2Client();
      const bucket = process.env.R2_BUCKET_NAME;
      const key = videoRecord.storageKey || videoRecord.filepath.replace("r2://", "");

      const commandInput = {
        Bucket: bucket,
        Key: key,
      };

      if (rangeHeader) {
        commandInput.Range = rangeHeader;
      }

      const response = await client.send(new GetObjectCommand(commandInput));

      const status = rangeHeader ? 206 : 200;
      res.status(status);
      res.setHeader("Accept-Ranges", "bytes");
      if (response.ContentRange) {
        res.setHeader("Content-Range", response.ContentRange);
      }
      if (response.ContentLength !== undefined) {
        res.setHeader("Content-Length", response.ContentLength);
      }
      res.setHeader("Content-Type", response.ContentType || videoRecord.filetype || "video/mp4");
      res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
      res.setHeader("Access-Control-Allow-Origin", "*");

      return response.Body.pipe(res);
    } catch (err) {
      console.error("[Storage] Error streaming from R2:", err.message);
      if (!res.headersSent) {
        return res.status(500).json({ message: "Error streaming video from cloud storage." });
      }
      return;
    }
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
      // Fallback: If not found on local disk, attempt reading from R2 by filename
      try {
        const client = getR2Client();
        const key = `videos/${videoRecord.filename || path.basename(filePath)}`;
        const commandInput = { Bucket: process.env.R2_BUCKET_NAME, Key: key };
        if (rangeHeader) commandInput.Range = rangeHeader;
        const response = await client.send(new GetObjectCommand(commandInput));

        res.status(rangeHeader ? 206 : 200);
        res.setHeader("Accept-Ranges", "bytes");
        if (response.ContentRange) res.setHeader("Content-Range", response.ContentRange);
        if (response.ContentLength !== undefined) res.setHeader("Content-Length", response.ContentLength);
        res.setHeader("Content-Type", response.ContentType || videoRecord.filetype || "video/mp4");
        res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
        res.setHeader("Access-Control-Allow-Origin", "*");
        return response.Body.pipe(res);
      } catch (r2Err) {
        console.error("[Storage] R2 fallback also failed:", r2Err.message);
        return res.status(404).json({ message: "Video file not found on disk or cloud storage." });
      }
    } else {
      return res.status(404).json({ message: "Video file not found on disk." });
    }
  }

  const stat = fs.statSync(filePath);
  const fileSize = stat.size;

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
      "Content-Type": videoRecord.filetype || "video/mp4",
      "Cross-Origin-Resource-Policy": "cross-origin",
      "Access-Control-Allow-Origin": "*",
    });
    return file.pipe(res);
  } else {
    res.writeHead(200, {
      "Content-Length": fileSize,
      "Content-Type": videoRecord.filetype || "video/mp4",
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
    try {
      const client = getR2Client();
      const bucket = process.env.R2_BUCKET_NAME;
      const key = videoRecord.storageKey || videoRecord.filepath.replace("r2://", "");

      const response = await client.send(
        new GetObjectCommand({
          Bucket: bucket,
          Key: key,
        })
      );

      res.setHeader("Content-Disposition", `attachment; filename="${downloadFilename}"`);
      res.setHeader("Content-Type", response.ContentType || videoRecord.filetype || "video/mp4");
      if (response.ContentLength !== undefined) {
        res.setHeader("Content-Length", response.ContentLength);
      }

      return response.Body.pipe(res);
    } catch (err) {
      console.error("[Storage] Error downloading from R2:", err.message);
      if (!res.headersSent) {
        return res.status(500).json({ message: "Error downloading video from cloud storage." });
      }
      return;
    }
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
      try {
        const client = getR2Client();
        const key = `videos/${videoRecord.filename || path.basename(filePath)}`;
        const response = await client.send(
          new GetObjectCommand({
            Bucket: process.env.R2_BUCKET_NAME,
            Key: key,
          })
        );
        res.setHeader("Content-Disposition", `attachment; filename="${downloadFilename}"`);
        res.setHeader("Content-Type", response.ContentType || videoRecord.filetype || "video/mp4");
        if (response.ContentLength !== undefined) {
          res.setHeader("Content-Length", response.ContentLength);
        }
        return response.Body.pipe(res);
      } catch (r2Err) {
        return res.status(404).json({ message: "Video file not found on disk or cloud storage." });
      }
    } else {
      return res.status(404).json({ message: "Video file not found on disk." });
    }
  }

  const stat = fs.statSync(filePath);
  res.setHeader("Content-Disposition", `attachment; filename="${downloadFilename}"`);
  res.setHeader("Content-Type", videoRecord.filetype || "video/mp4");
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
  getStorageDriver,
  getR2Client,
  getUploadDirectory,
  uploadVideoFile,
  streamVideo,
  streamDownload,
};
