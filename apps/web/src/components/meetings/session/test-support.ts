import type { MeetingSessionContextValue } from "./meeting-session-context";

export const session: MeetingSessionContextValue = {
  title: "Product",
  connection: "connected",
  participants: [],
  onRetry: () => {},
  controls: {
    microphoneEnabled: true,
    cameraEnabled: false,
    sharing: false,
    onMicrophone: () => {},
    onCamera: () => {},
    onShare: () => {},
    onDevices: () => {},
    onLeave: () => {},
  },
  accessibility: {
    id: "meeting-session-call-1",
    "aria-label": "Meeting in Product",
    "aria-description": "Joined this meeting. Media connected.",
  },
};
