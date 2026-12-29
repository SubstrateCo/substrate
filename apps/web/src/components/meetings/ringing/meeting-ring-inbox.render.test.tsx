import "@/components/test-support";
import type { MeetingRing } from "@substrate/contracts/meetings";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { StrictMode } from "react";

import { MeetingWorkspaceContext } from "@/components/meetings/meeting-context";
import { createMeetingSoundController } from "@/components/meetings/sounds";
import { queryKeys } from "@/queries/keys";
import { conversationsQueryOptions } from "@/queries/messaging/options";
import { createMutationErrorCache } from "@/queries/refresh-error-cache";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, expect, mock, test } from "bun:test";

const requests: unknown[] = [];
let failDecline = false;
let inboxReads = 0;
let pendingDecline: Promise<void> | undefined;
let nextRing: MeetingRing | undefined;
const ring: MeetingRing = {
  id: "ring",
  conversationId: "conversation",
  callId: "call",
  callerActorId: "caller",
  targetActorId: "target",
  callerDisplayName: "Caller",
  state: "pending",
  createdAt: new Date().toISOString(),
  expiresAt: new Date(Date.now() + 60_000).toISOString(),
};
const ringFetch = async (_input: RequestInfo | URL, init?: RequestInit) => {
  if (init?.method === "GET") {
    inboxReads++;
    return Response.json({
      success: true,
      data: { rings: nextRing ? [nextRing] : [], serverNow: new Date().toISOString() },
    });
  }
  requests.push(await new Response(init?.body).json());
  if (failDecline)
    return Response.json(
      { success: false, error: { code: "INTERNAL_ERROR", message: "Internal failure" } },
      { status: 500 },
    );
  await pendingDecline;
  return Response.json({ success: true, data: {} });
};
const clientModule = { ...(await import("@/api/client")) };
await mock.module("@/api/client", () => ({
  ...clientModule,
  api: clientModule.createApi(
    Object.assign(ringFetch, { preconnect: globalThis.fetch.preconnect }),
    { wrap: (fetch) => fetch },
  ).api.v1,
}));
const health = { ...(await import("@/queries/realtime/health")) };
await mock.module("@/queries/realtime/health", () => ({ ...health, useRealtimeLive: () => true }));
const { MeetingRingInbox } = await import("./meeting-ring-inbox");
const clients: QueryClient[] = [];

afterEach(() => {
  cleanup();
  for (const client of clients) client.clear();
  clients.length = 0;
  requests.length = 0;
  failDecline = false;
  inboxReads = 0;
  pendingDecline = undefined;
  nextRing = undefined;
});

function renderInbox(sounds?: ReturnType<typeof createMeetingSoundController>) {
  const error = mock(() => "decline-error");
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity } },
    mutationCache: createMutationErrorCache({ error }),
  });
  clients.push(client);
  client.setQueryData(queryKeys.meetingRingInbox("org"), {
    rings: [ring],
    serverNow: new Date().toISOString(),
  });
  client.setQueryData(conversationsQueryOptions("org", ring.conversationId).queryKey, []);
  const view = render(
    <QueryClientProvider client={client}>
      <MeetingWorkspaceContext
        value={sounds ? { userId: "user", openMeeting: mock(), selection: null, sounds } : null}
      >
        <StrictMode>
          <MeetingRingInbox organizationId="org" />
        </StrictMode>
      </MeetingWorkspaceContext>
    </QueryClientProvider>,
  );
  return { view, error, client };
}

test("the incoming ring stops when the inbox closes", async () => {
  const sounds = createMeetingSoundController();
  const setRing = mock(sounds.setRing.bind(sounds));
  try {
    const { view } = renderInbox({ ...sounds, setRing });
    await Promise.resolve();
    expect(setRing).toHaveBeenLastCalledWith(expect.objectContaining({ id: ring.id }));
    expect(setRing).not.toHaveBeenCalledWith(null);
    view.unmount();
    await Promise.resolve();
    expect(setRing).toHaveBeenLastCalledWith(null);
  } finally {
    sounds.dispose();
  }
});

test("a late decline cannot silence the next incoming call", async () => {
  const pending = Promise.withResolvers<void>();
  pendingDecline = pending.promise;
  const sounds = createMeetingSoundController();
  const setRing = mock(sounds.setRing.bind(sounds));
  try {
    const { client, view } = renderInbox({ ...sounds, setRing });
    fireEvent.click(view.getByRole("button", { name: "Decline" }));
    await waitFor(() => expect(requests).toHaveLength(1));
    nextRing = { ...ring, id: "second", callId: "next", callerDisplayName: "Sam" };
    client.setQueryData(queryKeys.meetingRingInbox("org"), {
      rings: [nextRing],
      serverNow: new Date().toISOString(),
    });
    await view.findByText("Sam is calling");
    pending.resolve();
    await waitFor(() => expect(inboxReads).toBe(1));
    expect(setRing).toHaveBeenLastCalledWith(expect.objectContaining({ id: "second" }));
  } finally {
    cleanup();
    sounds.dispose();
  }
});

test("a failed decline reports decline copy and keeps the incoming call available", async () => {
  failDecline = true;
  const { view, error } = renderInbox();
  fireEvent.click(view.getByRole("button", { name: "Decline" }));
  await waitFor(() => expect(error).toHaveBeenCalledWith("Couldn’t decline this call."));
  expect(requests).toEqual([{ organizationId: "org", ringId: "ring", response: "declined" }]);
  await waitFor(() =>
    expect(view.getByRole("button", { name: "Decline" }).hasAttribute("disabled")).toBe(false),
  );
  expect(view.getByLabelText("Incoming meeting call")).toBeTruthy();
  expect(inboxReads).toBe(0);
});

test("a successful decline refreshes the inbox and removes the call without an error", async () => {
  const { view, error } = renderInbox();
  fireEvent.click(view.getByRole("button", { name: "Decline" }));
  await waitFor(() => expect(view.queryByLabelText("Incoming meeting call")).toBeNull());
  expect(requests).toEqual([{ organizationId: "org", ringId: "ring", response: "declined" }]);
  expect(inboxReads).toBe(1);
  expect(error).not.toHaveBeenCalled();
});
