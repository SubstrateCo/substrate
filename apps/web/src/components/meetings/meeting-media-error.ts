export function meetingMediaError(
  error: Error,
  source?: "microphone" | "camera" | "screen",
): string {
  let device = "Microphone or camera";
  if (source === "microphone") device = "Microphone";
  if (source === "camera") device = "Camera";
  if (source === "screen") device = "Screen recording";
  if (error instanceof DOMException) {
    if (error.name === "NotAllowedError" || error.name === "SecurityError")
      return `${device} access was denied or cancelled. Allow access in your system privacy settings, then try again.`;
    if (error.name === "NotFoundError" || error.name === "DevicesNotFoundError")
      return `${device} was not found. Connect a device or join with it turned off.`;
    if (error.name === "NotReadableError" || error.name === "TrackStartError")
      return "This device is busy or unavailable. Close other apps using it, or choose another device.";
    if (error.name === "OverconstrainedError")
      return "The selected device is unavailable. Choose another device in Device settings.";
  }
  return error.message;
}
