import { meetingWindowName, meetingWindowPath } from "@substrate/contracts/desktop/links";
import type { MeetingDurationMinutes } from "@substrate/contracts/meetings";

import type { MessageLocation } from "@/queries/messaging/messages/new-messages";

export type MeetingWindowMessage =
  | { type: "query" }
  | { type: "preview-ready" | "answer"; userId: string; callId: string }
  | { type: "active"; scope: MessageLocation; windowId: string }
  | { type: "closed" | "ended"; windowId: string }
  | { type: "navigate"; href: string };

export const meetingWindowHeartbeatMs = 5_000;
export const meetingWindowStaleMs = 3 * meetingWindowHeartbeatMs;
export const meetingWindowWatchMs = 1_000;

export function openMeetingWindowChannel(onMessage: (message: MeetingWindowMessage) => void) {
  const channel = new BroadcastChannel("substrate-meeting-window");
  channel.onmessage = ({ data }: MessageEvent<MeetingWindowMessage>) => onMessage(data);
  return {
    post: (message: MeetingWindowMessage) => channel.postMessage(message),
    close: () => channel.close(),
  };
}

export function meetingWindowURL(
  scope: MessageLocation & {
    callId?: string;
    durationMinutes?: MeetingDurationMinutes;
    ringId?: string;
  },
) {
  const url = new URL(meetingWindowPath, window.location.origin);
  const params: [string, string | undefined][] = [
    ["workspaceId", scope.organizationId],
    ["conversationId", scope.conversationId],
    ["threadId", scope.threadId],
    ["callId", scope.callId],
    ["ringId", scope.ringId],
    ["durationMinutes", scope.durationMinutes ? String(scope.durationMinutes) : undefined],
  ];
  for (const [key, value] of params) if (value) url.searchParams.set(key, value);
  return url.href;
}

export function openMeetingWindow(url: string) {
  return window.open(url, meetingWindowName, "popup,width=1120,height=760");
}
