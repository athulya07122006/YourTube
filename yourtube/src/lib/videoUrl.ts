/**
 * Shared utility for normalizing video URLs across YourTube.
 * Handles backslash-to-slash conversion, http passthrough, URI encoding, and thumbnail seek offset.
 */
export function getVideoUrl(filepath?: string): string {
  if (!filepath) return "";

  // Normalize backslashes for cross-platform compatibility
  const normalized = filepath.replace(/\\/g, "/").trim();

  // If already an absolute HTTP/HTTPS URL, pass through
  if (normalized.startsWith("http://") || normalized.startsWith("https://")) {
    return encodeURI(normalized);
  }

  let backendBase =
    process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:5000";

  // Dynamic LAN fallback only when on a local private network
  if (typeof window !== "undefined") {
    const host = window.location.hostname;
    const isPrivateLan = /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host);
    if (isPrivateLan && (!backendBase || backendBase.includes("localhost"))) {
      backendBase = `http://${host}:5000`;
    }
  }

  // Handle Cloudflare R2 object key URIs
  if (normalized.startsWith("r2://")) {
    const key = normalized.replace("r2://", "");
    return `${backendBase}/video/stream-key/${encodeURIComponent(key)}`;
  }

  const cleanPath = normalized.startsWith("/")
    ? normalized.slice(1)
    : normalized;

  // Encode each segment of path to safely handle special chars or spaces in filenames
  const encodedSegments = cleanPath
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");

  return `${backendBase}/${encodedSegments}`;
}

/**
 * Returns the video URL with a seek fragment (#t=0.1) so browser <video>
 * elements will seek to 0.1s to capture and display a thumbnail poster.
 */
export function getVideoThumbnailUrl(filepath?: string): string {
  const url = getVideoUrl(filepath);
  if (!url) return "";
  return `${url}#t=0.1`;
}
