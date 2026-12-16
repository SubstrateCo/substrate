import { meetingWindowName, meetingWindowPath } from "@substrate/contracts/desktop/links";
import type { MeetingDurationMinutes } from "@substrate/contracts/meetings";

import type { MessageLocation } from "@/queries/messaging/messages/new-messages";

/**
 * Messages between the workspace window and the meeting window. The meeting window owns the call;
 * the workspace window only mirrors which meeting is open and follows links opened from the call.
 */
export type MeetingWindowMessage =
  | { type: "query" }
  | { type: "preview-ready" | "answer"; userId: string; callId: string }
  | { type: "active"; scope: MessageLocation; windowId: string }
  | { type: "closed"; windowId: string }
  | { type: "navigate"; href: string };

/**
 * The meeting window announces "active" when it opens, when asked, and again at this interval. A
 * closing window cannot always deliver "closed", so a workspace window without a handle to it, as
 * after a reload, treats three missed announcements as closed.
 */
export const meetingWindowHeartbeatMs = 5_000;
export const meetingWindowStaleMs = 3 * meetingWindowHeartbeatMs;
/** While a meeting is open, the workspace window checks this often whether its window closed. */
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
  url.searchParams.set("workspaceId", scope.organizationId);
  url.searchParams.set("conversationId", scope.conversationId);
  if (scope.threadId) url.searchParams.set("threadId", scope.threadId);
  if (scope.callId) url.searchParams.set("callId", scope.callId);
  if (scope.ringId) url.searchParams.set("ringId", scope.ringId);
  if (scope.durationMinutes) url.searchParams.set("durationMinutes", String(scope.durationMinutes));
  return url.href;
}

/** Opens the meeting window, or returns null when the browser blocks it. */
export function openMeetingWindow(url: string) {
  return window.open(url, meetingWindowName, "popup,width=1120,height=760");
}
