import "@/components/test-support";
import type { MeetingRing } from "@substrate/contracts/meetings";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { createMeetingSoundController } from "@/components/meetings/sounds";
import type { Conversation } from "@/lib/messaging/conversations";
import { queryKeys } from "@/queries/keys";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, jest, mock, test } from "bun:test";

const conversations = { ...(await import("@/queries/messaging/conversations/conversations")) };
await mock.module("@/queries/messaging/conversations/conversations", () => ({
  ...conversations,
  useConversationMembers: () => [{ actorId: "target", name: "Alex", type: "human", image: null }],
}));
const health = { ...(await import("@/queries/realtime/health")) };
await mock.module("@/queries/realtime/health", () => ({ ...health, useRealtimeLive: () => true }));
await mock.module("@/components/meetings/ringing/use-ring-sound", () => ({
  useRingSound: () => {},
}));
const { MeetingOutgoingCalls, MeetingCallStatus, MeetingAbsentMembers } =
  await import("./meeting-outgoing-calls");

afterEach(() => {
  cleanup();
  jest.useRealTimers();
});

test("one outgoing call observer serves both views and expires their shared state", async () => {
  jest.useFakeTimers();
  const now = Date.now();
  const ring: MeetingRing = {
    id: "ring",
    conversationId: "conversation",
    callId: "call",
    callerActorId: "caller",
    targetActorId: "target",
    callerDisplayName: "Caller",
    state: "pending",
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + 1000).toISOString(),
  };
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  const key = queryKeys.meetingRingList("org", "conversation", "call");
  client.setQueryData(key, { rings: [ring], serverNow: ring.createdAt });
  const sounds = createMeetingSoundController();
  // SAFETY: The member hook is mocked and the owner only reads the conversation ID.
  const conversation = { id: "conversation" } as Conversation;
  const view = render(
    <QueryClientProvider client={client}>
      <MeetingOutgoingCalls
        organizationId="org"
        conversation={conversation}
        callId="call"
        participantId="participant"
        presentActorIds={["caller"]}
      >
        {(state) => (
          <>
            <MeetingCallStatus sounds={sounds} state={state} presentActorIds={["caller"]} />
            <MeetingAbsentMembers sounds={sounds} state={state} />
          </>
        )}
      </MeetingOutgoingCalls>
    </QueryClientProvider>,
  );
  expect(client.getQueryCache().find({ queryKey: key })?.getObserversCount()).toBe(1);
  expect(view.getByRole("button", { name: "Stop calling" })).toBeTruthy();
  expect(view.queryByRole("button", { name: "Call again Alex" })).toBeNull();
  await act(() => jest.advanceTimersByTime(1002));
  expect(view.getByRole("button", { name: "Call again Alex" })).toBeTruthy();
  expect(view.queryByRole("button", { name: "Stop calling" })).toBeNull();
  view.unmount();
  expect(client.getQueryCache().find({ queryKey: key })?.getObserversCount()).toBe(0);
  client.clear();
  sounds.dispose();
});
