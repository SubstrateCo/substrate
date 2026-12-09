import type { MediaSource } from "./types";

export interface MeetingFallback {
  track: MediaStreamTrack;
  dispose(): void;
}

/** Live zero-content media keeps the SFU allocation without keeping a device open. */
export function createMeetingFallback(source: MediaSource): MeetingFallback {
  if (source === "microphone") {
    const context = new AudioContext();
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    const destination = context.createMediaStreamDestination();
    gain.gain.value = 0;
    oscillator.frequency.value = 20;
    oscillator.connect(gain).connect(destination);
    oscillator.start();
    void context.resume().catch(() => {});
    const track = destination.stream.getAudioTracks()[0]!;
    return {
      track,
      dispose() {
        track.stop();
        oscillator.stop();
        oscillator.disconnect();
        gain.disconnect();
        destination.disconnect();
        void context.close().catch(() => {});
      },
    };
  }
  const canvas = document.createElement("canvas");
  canvas.width = 640;
  canvas.height = 360;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Could not create muted meeting video.");
  const draw = () => {
    context.fillStyle = "black";
    context.fillRect(0, 0, canvas.width, canvas.height);
  };
  draw();
  const track = canvas.captureStream(1).getVideoTracks()[0]!;
  // A static canvas produces no further frames. Draw while muted, including after a replacement.
  const timer = setInterval(draw, 1_000);
  return {
    track,
    dispose() {
      clearInterval(timer);
      track.stop();
      canvas.width = canvas.height = 0;
    },
  };
}
