export function imagePreviewType(contentType: string | null | undefined, filename?: string) {
  if (
    (!contentType || contentType === "application/octet-stream") &&
    filename?.toLowerCase().endsWith(".gif")
  )
    return "image/gif";
  return contentType && ["image/png", "image/jpeg", "image/webp", "image/gif"].includes(contentType)
    ? contentType
    : null;
}

/** A media kind is a playback candidate, not a guarantee that its codec is supported. */
export function fileMediaKind(contentType: string | null | undefined): "audio" | "video" | null {
  const match = contentType?.match(/^(audio|video)\/[a-z0-9!#$&^_.+-]+$/i);
  if (!match) return null;
  return match[1]!.toLowerCase() === "audio" ? "audio" : "video";
}
