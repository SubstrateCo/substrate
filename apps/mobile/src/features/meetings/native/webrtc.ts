import { NativeModules } from "react-native";

import { installMeetingPolyfills } from "./polyfills";
import type { NativeWebRTC } from "./types";

let loaded: NativeWebRTC | null | undefined;

/**
 * React Native WebRTC, with its globals registered, or null when this build has no WebRTC
 * native module (a dev client built before calls existed). The module is required only after the
 * check: importing it without the native side throws.
 */
export function nativeWebRTC(): NativeWebRTC | null {
  if (loaded !== undefined) return loaded;
  if (!NativeModules.WebRTCModule) {
    loaded = null;
    return loaded;
  }
  installMeetingPolyfills();
  // oxlint-disable-next-line typescript/no-require-imports -- A static import would load the native module before the availability check.
  const webrtc: NativeWebRTC = require("react-native-webrtc");
  webrtc.registerGlobals();
  loaded = webrtc;
  return loaded;
}
