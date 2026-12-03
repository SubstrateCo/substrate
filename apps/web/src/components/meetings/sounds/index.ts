import { createSoundLifecycle } from "./lifecycle";
import { createWebAudioOutput } from "./web-audio";

export type { MeetingAudioStatus, MeetingRing, MeetingSoundCue } from "./lifecycle";
export type { MeetingOutputStatus } from "./output-routing";

export function createMeetingSoundController() {
  const controller = createSoundLifecycle(createWebAudioOutput());
  const onPageHide = () => controller.stopAll();
  if (typeof window !== "undefined") window.addEventListener("pagehide", onPageHide);
  return {
    ...controller,
    dispose() {
      if (typeof window !== "undefined") window.removeEventListener("pagehide", onPageHide);
      controller.dispose();
    },
  };
}

export type MeetingSoundController = ReturnType<typeof createMeetingSoundController>;
