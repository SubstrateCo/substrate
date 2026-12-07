import { errorName } from "@substrate/contracts/meetings/media/errors";
import type { MeetingMediaEnvironment } from "@substrate/contracts/meetings/media/types";

import type { CameraFacing, NativeWebRTC } from "./types";

type NativeStream = Awaited<ReturnType<NativeWebRTC["mediaDevices"]["getUserMedia"]>>;

/**
 * React Native WebRTC rejects with a plain `{ name, message }` object. The meeting reports only
 * `Error`s, so the failure keeps its name inside one.
 */
export function captureFailure(failure: unknown): Error {
  if (failure instanceof Error) return failure;
  const message =
    typeof failure === "object" && failure && "message" in failure && failure.message
      ? String(failure.message)
      : "Couldn’t start your microphone or camera.";
  const error = new Error(message);
  const name = errorName(failure);
  if (name) error.name = name;
  return error;
}

/** Adds the chosen phone camera to a video request that names no device. */
export function withFacing(
  constraints: MediaStreamConstraints | undefined,
  facing: CameraFacing,
): MediaStreamConstraints {
  const video = constraints?.video;
  if (!video) return { audio: constraints?.audio ?? false, video: false };
  const request = typeof video === "object" ? video : {};
  return {
    audio: constraints?.audio ?? false,
    video: request.deviceId ? request : { ...request, facingMode: facing },
  };
}

/**
 * The meeting controller's capture devices on a phone. A local track's `stop` also releases the
 * native capture, which React Native WebRTC keeps until `release`; without it the camera stays on.
 * Phones do not share their screen from a call yet.
 */
export function nativeMediaEnvironment(
  webrtc: NativeWebRTC,
  facing: () => CameraFacing,
): MeetingMediaEnvironment {
  const devices = webrtc.mediaDevices;
  const getUserMedia = async (constraints?: MediaStreamConstraints) => {
    let stream: NativeStream;
    try {
      // SAFETY: React Native WebRTC accepts the web constraint dictionary it normalises itself.
      stream = await devices.getUserMedia(withFacing(constraints, facing()) as never);
    } catch (failure) {
      throw captureFailure(failure);
    }
    for (const track of stream.getTracks()) {
      const stop = track.stop.bind(track);
      track.stop = () => {
        stop();
        track.release();
      };
    }
    // SAFETY: React Native WebRTC implements the stream and track members the controller uses.
    return stream as unknown as MediaStream;
  };
  return {
    devices: {
      getUserMedia,
      getDisplayMedia: () =>
        Promise.reject(
          Object.assign(new Error("Screen sharing isn’t available in the mobile app yet."), {
            name: "NotSupportedError",
          }),
        ),
      // SAFETY: React Native WebRTC lists devices in the web `MediaDeviceInfo` shape.
      enumerateDevices: async () => (await devices.enumerateDevices()) as MediaDeviceInfo[],
      // Phones report no device changes; a new headset changes the audio route, not capture.
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    },
  };
}
