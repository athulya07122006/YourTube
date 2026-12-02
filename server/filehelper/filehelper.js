import multer from "multer";
import fs from "fs";
import path from "path";
import os from "os";
import crypto from "crypto";

// Configurable upload directory helper
export const getUploadDirectory = () => {
  if (process.env.UPLOAD_DIR) {
    return path.resolve(process.env.UPLOAD_DIR);
  }
  if (process.env.NODE_ENV === "test") {
    return path.join(os.tmpdir(), "yourtube_test_uploads");
  }
  return path.resolve("uploads");
};

export const generateUploadFilename = (originalname = "video.mp4") => {
  const timestamp = new Date().toISOString().replace(/:/g, "-");
  const uniqueId = crypto.randomUUID();
  const sanitizedOriginalName = String(originalname).replace(/[^a-zA-Z0-9.-]/g, "_");
  return `${timestamp}-${uniqueId}-${sanitizedOriginalName}`;
};

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const uploadDir = getUploadDirectory();
    if (!fs.existsSync(uploadDir)) {
      fs.mkdirSync(uploadDir, { recursive: true });
    }
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    cb(null, generateUploadFilename(file.originalname));
  },
});

const allowedMimetypes = [
  "video/mp4",
  "video/webm",
  "video/quicktime",
  "video/x-msvideo",
  "video/x-matroska",
  "video/ogg",
];

const fileFilter = (req, file, cb) => {
  if (allowedMimetypes.includes(file.mimetype) || file.mimetype.startsWith("video/")) {
    cb(null, true);
  } else {
    cb(new Error("Invalid file type. Only video files (MP4, WebM, MOV, AVI) are supported."), false);
  }
};

const upload = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: 100 * 1024 * 1024, // 100MB maximum
  },
});

export default upload;
