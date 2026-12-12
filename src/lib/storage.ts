import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const ALLOWED_AUDIO = new Set([
  "audio/webm",
  "audio/ogg",
  "audio/mpeg",
  "audio/mp4",
  "audio/wav",
  "audio/x-wav",
  "audio/wave",
]);

const MAX_BYTES = 8 * 1024 * 1024;

function uploadRoot() {
  return process.env.UPLOAD_DIR || "uploads";
}

export function isAllowedAudioType(mime: string) {
  return ALLOWED_AUDIO.has(mime) || mime.startsWith("audio/");
}

export async function saveAudioUpload(file: File, folder: string) {
  if (!isAllowedAudioType(file.type || "audio/webm")) {
    throw new Error("Unsupported audio type");
  }
  if (file.size > MAX_BYTES) {
    throw new Error("Audio file too large (max 8MB)");
  }

  const ext = extensionFor(file.type || "audio/webm", file.name);
  const key = `${folder}/${randomUUID()}${ext}`;

  if (process.env.S3_BUCKET && process.env.S3_ACCESS_KEY_ID) {
    // S3 path reserved for production; local fallback remains default for MVP.
    // Implement with AWS SDK when credentials are provided.
    throw new Error(
      "S3 upload is configured but SDK wiring is not enabled in this MVP. Clear S3_* vars to use local storage.",
    );
  }

  const absDir = path.join(process.cwd(), uploadRoot(), folder);
  await mkdir(absDir, { recursive: true });
  const filename = path.basename(key);
  const absPath = path.join(absDir, filename);
  const buffer = Buffer.from(await file.arrayBuffer());
  await writeFile(absPath, buffer);

  // Served via authenticated /api/media route, not as a public static URL.
  return `/api/media/${folder}/${filename}`;
}

function extensionFor(mime: string, name: string) {
  const fromName = path.extname(name);
  if (fromName) return fromName;
  if (mime.includes("webm")) return ".webm";
  if (mime.includes("ogg")) return ".ogg";
  if (mime.includes("mpeg") || mime.includes("mp3")) return ".mp3";
  if (mime.includes("mp4") || mime.includes("m4a")) return ".m4a";
  if (mime.includes("wav")) return ".wav";
  return ".webm";
}

export function resolveMediaPath(relativeUrl: string) {
  const cleaned = relativeUrl.replace(/^\/api\/media\//, "").replace(/^\/+/, "");
  const abs = path.join(process.cwd(), uploadRoot(), cleaned);
  const root = path.join(process.cwd(), uploadRoot());
  if (!abs.startsWith(root)) {
    throw new Error("Invalid media path");
  }
  return abs;
}

/**
 * Persist a remote recording (e.g. Uplift presigned URL, ~1h TTL) to local disk
 * so call history keeps working after the provider link expires.
 */
export async function saveRemoteAudio(
  sourceUrl: string,
  folder: string,
  preferredExt = ".mp3",
): Promise<string | null> {
  try {
    const res = await fetch(sourceUrl);
    if (!res.ok) {
      console.error("Remote audio download failed", {
        status: res.status,
        folder,
      });
      return null;
    }

    const contentType = res.headers.get("content-type") || "audio/mpeg";
    const buffer = Buffer.from(await res.arrayBuffer());
    if (!buffer.length) return null;
    if (buffer.length > MAX_BYTES * 4) {
      console.error("Remote audio too large to store", {
        folder,
        bytes: buffer.length,
      });
      return null;
    }

    const ext = extensionFor(contentType, `recording${preferredExt}`);
    const key = `${folder}/${randomUUID()}${ext}`;
    const absDir = path.join(process.cwd(), uploadRoot(), folder);
    await mkdir(absDir, { recursive: true });
    const filename = path.basename(key);
    await writeFile(path.join(absDir, filename), buffer);
    return `/api/media/${folder}/${filename}`;
  } catch (error) {
    console.error(
      "Remote audio persist error",
      error instanceof Error ? error.message : "unknown",
    );
    return null;
  }
}
