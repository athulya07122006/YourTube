import fs from "fs";

/**
 * Validates real video container signatures:
 * - MP4 / MOV: offset 4..7 is "ftyp" (ISO Base Media File Format)
 * - WebM / MKV: offset 0..3 is 0x1A 0x45 0xDF 0xA3 (EBML)
 * - AVI: offset 0..3 is "RIFF" and offset 8..11 is "AVI "
 * - OGG: offset 0..3 is "OggS"
 *
 * Plain text, HTML, and other non-video files are strictly rejected.
 */
export const validateVideoSignature = (filePath) => {
  if (!fs.existsSync(filePath)) {
    return { valid: false, error: "File not found on disk." };
  }

  const stat = fs.statSync(filePath);
  if (stat.size < 16) {
    return {
      valid: false,
      error: "File is too small to be a valid video container.",
    };
  }

  const fd = fs.openSync(filePath, "r");
  const buffer = Buffer.alloc(Math.min(64, stat.size));
  fs.readSync(fd, buffer, 0, buffer.length, 0);
  fs.closeSync(fd);

  // 1. MP4 / MOV (ISO Base Media File Format: 'ftyp' at offset 4)
  if (buffer.length >= 8 && buffer.toString("ascii", 4, 8) === "ftyp") {
    const brand =
      buffer.length >= 12 ? buffer.toString("ascii", 8, 12).trim() : "";
    const isQuickTime = brand === "qt";
    return {
      valid: true,
      format: isQuickTime ? "QuickTime" : "MP4",
      mimetype: isQuickTime ? "video/quicktime" : "video/mp4",
      size: stat.size,
    };
  }

  // 2. WebM / MKV (EBML: 0x1A 0x45 0xDF 0xA3 at offset 0)
  if (
    buffer.length >= 4 &&
    buffer.slice(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))
  ) {
    return {
      valid: true,
      format: "WebM/Matroska",
      mimetype: "video/webm",
      size: stat.size,
    };
  }

  // 3. AVI (RIFF ... AVI  at offsets 0 and 8)
  if (
    buffer.length >= 12 &&
    buffer.toString("ascii", 0, 4) === "RIFF" &&
    buffer.toString("ascii", 8, 12) === "AVI "
  ) {
    return {
      valid: true,
      format: "AVI",
      mimetype: "video/x-msvideo",
      size: stat.size,
    };
  }

  // 4. OGG (OggS at offset 0)
  if (buffer.length >= 4 && buffer.toString("ascii", 0, 4) === "OggS") {
    return {
      valid: true,
      format: "Ogg",
      mimetype: "video/ogg",
      size: stat.size,
    };
  }

  return {
    valid: false,
    error:
      "Invalid video file signature. The uploaded file is corrupted or not a supported video format (supported: MP4, MOV, WebM, AVI, OGG).",
  };
};
