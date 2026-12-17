import { useEffect, useState } from "react";

import { createMeetingSoundController } from "@/components/meetings/sounds";
import { useDisposeOnUnmount } from "@/hooks/lifecycle/use-dispose-on-unmount";
import { useMeetingRingPreferences } from "@/lib/device-preferences/meeting-ring";

/** This window's meeting sounds, on the person's chosen speaker and ring volume. */
export function useMeetingSounds(userId: string) {
  const [sounds] = useState(createMeetingSoundController);
  const preferences = useMeetingRingPreferences(userId);
  useEffect(() => {
    void sounds.setOutputDevice(preferences.speakerId);
  }, [preferences.speakerId, sounds]);
  useEffect(() => {
    sounds.setRingVolume(preferences.volume);
  }, [preferences.volume, sounds]);
  useDisposeOnUnmount(sounds, (controller) => controller.dispose());
  return sounds;
}
