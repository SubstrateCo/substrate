import "@/components/test-support";
import type { MeetingSnapshot } from "@substrate/contracts/meetings";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import type { ComponentProps, ReactNode } from "react";

import type { Conversation } from "@/lib/messaging/conversations";
import { queryKeys } from "@/queries/keys";
import type { MessageLocation } from "@/queries/messaging/messages/new-messages";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, mock, test } from "bun:test";

let selection: MessageLocation | null = null;
const openMeeting = mock();
await mock.module("@/components/meetings/meeting-context", () => ({
  useMeetingWorkspace: () => ({ selection, openMeeting }),
}));
await mock.module("@/components/workspace/workspace-scope-context", () => ({
  useWorkspaceScope: () => ({ organizationId: "org", userId: "user" }),
}));
const health = { ...(await import("@/queries/realtime/health")) };
await mock.module("@/queries/realtime/health", () => ({
  ...health,
  useRealtimeLive: () => true,
}));

const { CallMessage } = await import("./call-message");
const { ChannelMeetingAction } = await import("./channel-meeting-action");
const { TooltipProvider } = await import("@/components/ui/tooltip");

afterEach(() => {
  cleanup();
  selection = null;
  openMeeting.mockClear();
});

const conversation: Conversation = {
  id: "conversation",
  organizationId: "org",
  kind: "channel",
  subjectEntityId: null,
  name: "launch",
  private: true,
  createdBy: "user",
  createdAt: "2026-12-10T09:00:00Z",
  subject: null,
  canPost: true,
  archived: false,
  canArchive: false,
  organizations: [],
  partner: false,
  members: [],
  memberCount: 2,
  joined: true,
  sidebarSectionId: null,
  sidebarSortKey: null,
  sidebarHidden: false,
  canShare: true,
  canManage: false,
  canDelete: false,
};
const message: ComponentProps<typeof CallMessage>["message"] = {
  id: "call-root",
  conversationId: conversation.id,
  body: "",
  authorName: "Alice",
  authorActorEntityId: "alice",
  authorType: "human",
  authorExternal: false,
  authorImage: null,
  authorAvatar: null,
  authorProvider: null,
  createdAt: "2026-12-10T09:00:00Z",
  editedAt: null,
  deletedAt: null,
  settledAt: null,
  settledByName: null,
  threadId: null,
  replyCount: 0,
  hasLiveReplies: false,
  reactions: [],
  attachments: [],
  canModify: false,
  originTurnId: null,
  meeting: {
    id: "call",
    threadId: "call-root",
    startedAt: "2026-12-10T09:00:00Z",
    endedAt: null,
    participantCount: 2,
  },
};

function providers() {
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } },
  });
  const snapshot: MeetingSnapshot = {
    availability: "available",
    conversationId: conversation.id,
    call: {
      id: "call",
      threadId: "call-root",
      hostActorId: "alice",
      startedAt: message.meeting.startedAt,
      participants: [],
      tracks: [],
    },
  };
  client.setQueryData(queryKeys.meeting("org", conversation.id), snapshot);
  return function Providers({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={client}>
        <TooltipProvider>{children}</TooltipProvider>
      </QueryClientProvider>
    );
  };
}

test("the channel call message removes join while its call window is open and restores it after close", () => {
  const view = render(<CallMessage message={message} />, { wrapper: providers() });
  expect(view.getByRole("button", { name: "Join call" })).toBeTruthy();

  selection = { organizationId: "org", conversationId: conversation.id };
  view.rerender(<CallMessage message={message} />);
  expect(view.queryByRole("button", { name: "Join call" })).toBeNull();

  selection = null;
  view.rerender(<CallMessage message={message} />);
  expect(view.getByRole("button", { name: "Join call" })).toBeTruthy();
});

test("the channel header returns to the open call instead of offering to join it again", () => {
  const action = <ChannelMeetingAction organizationId="org" conversation={conversation} />;
  const view = render(action, { wrapper: providers() });
  expect(view.getByRole("button", { name: "Join call" })).toBeTruthy();

  selection = { organizationId: "org", conversationId: conversation.id };
  view.rerender(<ChannelMeetingAction organizationId="org" conversation={conversation} />);
  expect(view.queryByRole("button", { name: "Join call" })).toBeNull();
  fireEvent.click(view.getByRole("button", { name: "Return to call" }));
  expect(openMeeting).toHaveBeenCalledWith("org", conversation, undefined, undefined);
});
