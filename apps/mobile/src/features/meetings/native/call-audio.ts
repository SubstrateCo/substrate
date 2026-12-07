import { NativeModules } from "react-native";

type InCallManager = typeof import("react-native-incall-manager").default;

let loaded: InCallManager | null | undefined;

/** The in-call audio manager, or null when this build lacks its native module. */
function manager(): InCallManager | null {
  if (loaded !== undefined) return loaded;
  // oxlint-disable-next-line typescript/no-require-imports -- Loaded only when the native module exists.
  loaded = NativeModules.InCallManager ? require("react-native-incall-manager").default : null;
  return loaded ?? null;
}

/**
 * The phone's call audio: a call routes sound to the earpiece, a wired or Bluetooth headset when
 * one is connected, or the speaker. A video call starts on the speaker, as phone apps do; the
 * person can switch. The screen stays on while the call runs.
 */
export const callAudio = {
  available: () => manager() !== null,
  start(video: boolean) {
    const audio = manager();
    if (!audio) return;
    audio.start({ media: video ? "video" : "audio" });
    audio.setKeepScreenOn(true);
    audio.setForceSpeakerphoneOn(video);
  },
  setSpeaker(on: boolean) {
    manager()?.setForceSpeakerphoneOn(on);
  },
  stop() {
    const audio = manager();
    if (!audio) return;
    audio.setKeepScreenOn(false);
    audio.stop();
  },
  /** The system ringtone for an incoming call, until it is answered, declined or expires. */
  startRingtone() {
    manager()?.startRingtone("_DEFAULT_", [0, 600, 1_000], "playback", 30);
  },
  stopRingtone() {
    manager()?.stopRingtone();
  },
};
