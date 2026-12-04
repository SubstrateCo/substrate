import type { CameraQuality } from "../media/types";

export function cameraQuality(
  participantId: string,
  focusedId: string | null,
  screenSharing: boolean,
  tileWidth: number,
): CameraQuality {
  if (screenSharing) return "low";
  if (focusedId) return participantId === focusedId ? "high" : "low";
  return tileWidth < 360 ? "low" : "high";
}
