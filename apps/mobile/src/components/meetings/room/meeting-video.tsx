import { useEffect, useMemo } from "react";
import { StyleSheet } from "react-native";

import { nativeWebRTC } from "@/features/meetings/native/webrtc";

/**
 * One video track, filling its parent: `cover` for a camera, `contain` for a shared screen. React
 * Native WebRTC renders streams, so the track gets a stream of its own, released with the view.
 */
export function MeetingVideo({
  track,
  mirrored = false,
  contain = false,
}: {
  track: MediaStreamTrack;
  mirrored?: boolean;
  contain?: boolean;
}) {
  const webrtc = nativeWebRTC();
  const stream = useMemo(
    // SAFETY: tracks in a phone call are React Native WebRTC tracks.
    () => (webrtc ? new webrtc.MediaStream([track as never]) : null),
    [track, webrtc],
  );
  useEffect(() => () => stream?.release(false), [stream]);
  if (!webrtc || !stream) return null;
  const { RTCView } = webrtc;
  return (
    <RTCView
      streamURL={stream.toURL()}
      objectFit={contain ? "contain" : "cover"}
      mirror={mirrored}
      style={StyleSheet.absoluteFill}
    />
  );
}
