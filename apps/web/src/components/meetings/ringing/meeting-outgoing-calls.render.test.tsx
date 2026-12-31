import "@/components/test-support";
import type { MeetingRing } from "@substrate/contracts/meetings";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { MeetingSessionProvider } from "../session/meeting-session-context";
import { session } from "../session/test-support";
import { createMeetingSoundController } from "@/components/meetings/sounds";
import type { Conversation } from "@/lib/messaging/conversations";
import { queryKeys } from "@/queries/keys";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, expect, jest, mock, test } from "bun:test";
import { z } from "zod";

const ringRequest = z.object({ targetActorId: z.string(), requestId: z.uuid() });
const failures = new Set<string>();
const requests: z.infer<typeof ringRequest>[] = [];
const ringFetch = async (_input: RequestInfo | URL, init?: RequestInit) => {
  if (init?.method === "GET") return list();
  const request = ringRequest.parse(JSON.parse(z.string().parse(init?.body)));
  requests.push(request);
  if (failures.delete(request.targetActorId)) throw new TypeError("Lost response");
  return Response.json({ success: true, data: {} });
};
function pendingRing(targetActorId: string, lifetime = 30_000): MeetingRing {
  return {
    id: `ring-${targetActorId}`,
    conversationId: "conversation",
    callId: "call",
    callerActorId: "caller",
    targetActorId,
    callerDisplayName: "Caller",
    state: "pending",
    createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + lifetime).toISOString(),
  };
}
function ringList(...rings: MeetingRing[]) {
  return Response.json({ success: true, data: { rings, serverNow: new Date().toISOString() } });
}
const list = mock(async () => ringList());
const clientModule = { ...(await import("@/api/client")) };
await mock.module("@/api/client", () => ({
  ...clientModule,
  api: clientModule.createApi(
    Object.assign(ringFetch, { preconnect: globalThis.fetch.preconnect }),
    {
      wrap: (fetch) => fetch,
    },
  ).api.v1,
}));
const conversations = { ...(await import("@/queries/messaging/conversations/conversations")) };
const members = mock(() => [
  { actorId: "target", name: "Alex", type: "human", image: null },
  { actorId: "other", name: "Sam", type: "human", image: null },
]);
await mock.module("@/queries/messaging/conversations/conversations", () => ({
  ...conversations,
  useConversationMembers: members,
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
  failures.clear();
  requests.length = 0;
  list.mockClear();
  jest.useRealTimers();
});

function renderCalls(rings: MeetingRing[] = []) {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  const key = queryKeys.meetingRingList("org", "conversation", "call");
  client.setQueryData(key, { rings, serverNow: new Date().toISOString() });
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
        <MeetingSessionProvider value={{ ...session, sounds }}>
          <MeetingCallStatus />
          <MeetingAbsentMembers />
        </MeetingSessionProvider>
      </MeetingOutgoingCalls>
    </QueryClientProvider>,
  );
  return { view, client, key, sounds };
}

test("group call status counts invitations without searching members for each name", () => {
  let reads = 0;
  const group = Array.from({ length: 16 }, (_, i) => ({
    get actorId() {
      reads++;
      return `actor-${i}`;
    },
    name: `Member ${i}`,
    type: "human",
    image: null,
  }));
  members.mockReturnValueOnce(group);
  const { view } = renderCalls(group.map((_, i) => pendingRing(`actor-${i}`)));
  expect(view.getByText("Calling 16 people…")).toBeTruthy();
  expect(reads).toBeLessThanOrEqual(group.length * 8);
});

test.each([8, 32])(
  "group retries list %i failed members with linear member reads",
  async (size) => {
    let reads = 0;
    let peak = 0;
    const group = Array.from({ length: size }, (_, i) => ({
      get actorId() {
        peak = Math.max(peak, ++reads);
        return `actor-${i}`;
      },
      name: `Member ${i}`,
      type: "human",
      image: null,
    }));
    for (const member of group) failures.add(member.actorId);
    const original = members.getMockImplementation()!;
    members.mockImplementation(() => {
      reads = 0;
      return group;
    });
    try {
      const { view } = renderCalls();
      fireEvent.click(view.getByRole("button", { name: "Call again" }));
      await view.findByText(`Couldn’t confirm: ${group.map((m) => m.name).join(", ")}.`);
      expect(view.getAllByRole("button", { name: /^Retry Member/ })).toHaveLength(size);
      expect(peak).toBeLessThanOrEqual(size * 8);
    } finally {
      members.mockImplementation(original);
    }
  },
);

test("mixed invitations name the failed member and retry only their original request", async () => {
  failures.add("target");
  list.mockResolvedValueOnce(ringList(pendingRing("other")));
  const { view } = renderCalls();
  fireEvent.click(view.getByRole("button", { name: "Call again" }));
  await view.findByText("Calling Sam…");
  await view.findByText("Couldn’t confirm: Alex.");
  expect(view.getByRole("button", { name: "Stop calling" })).toBeTruthy();
  const original = requests.find((request) => request.targetActorId === "target");
  expect(requests.some((request) => request.targetActorId === "other")).toBe(true);
  fireEvent.click(view.getByRole("button", { name: "Retry" }));
  await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
  expect(requests).toHaveLength(3);
  expect(requests[2]).toEqual(original);
  await waitFor(() => expect(view.queryByText("Couldn’t confirm: Alex.")).toBeNull());
});

test("retrying one failed member leaves only the other member in the group retry", async () => {
  failures.add("target");
  failures.add("other");
  const { view } = renderCalls();
  fireEvent.click(view.getByRole("button", { name: "Call again" }));
  await view.findByText("Couldn’t confirm: Alex, Sam.");
  fireEvent.click(view.getByRole("button", { name: "Retry Alex" }));
  await view.findByText("Couldn’t confirm: Sam.");
  fireEvent.click(view.getByRole("button", { name: "Retry" }));
  await waitFor(() => expect(view.queryByRole("button", { name: "Retry" })).toBeNull());
  expect(requests.slice(2).map((request) => request.targetActorId)).toEqual(["target", "other"]);
});

test("a refreshed ring confirms a lost response even after the ring ends", async () => {
  failures.add("target");
  const ring = pendingRing("target");
  list.mockResolvedValueOnce(ringList(ring));
  const { view, client, key } = renderCalls();
  fireEvent.click(view.getByRole("button", { name: "Call Alex" }));
  await view.findByText("Calling Alex…");
  client.setQueryData(key, { rings: [{ ...ring, state: "declined" }] });
  await view.findByText("Alex declined.");
  expect(view.queryByRole("button", { name: "Retry" })).toBeNull();
});

test("successful invitations show both calls without a retry", async () => {
  list.mockResolvedValueOnce(ringList(pendingRing("target"), pendingRing("other")));
  const { view } = renderCalls();
  fireEvent.click(view.getByRole("button", { name: "Call again" }));
  await view.findByText("Calling 2 people…");
  expect(view.queryByRole("button", { name: "Retry" })).toBeNull();
  expect(requests).toHaveLength(2);
});

test("one outgoing call observer serves both views and expires their shared state", async () => {
  jest.useFakeTimers();
  const { view, client, key, sounds } = renderCalls([pendingRing("target", 1000)]);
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
