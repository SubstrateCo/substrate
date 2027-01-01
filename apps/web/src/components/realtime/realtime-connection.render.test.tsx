import "@/components/test-support";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";

import { useContext, useEffect, type ContextType } from "react";

import type { MeetingWorkspaceContextValue } from "@/components/meetings/meeting-context";
import { queryKeys } from "@/queries/keys";
import { act, render, waitFor } from "@testing-library/react";
import { afterEach, expect, mock, test } from "bun:test";

const router = { ...(await import("@tanstack/react-router")) };
const testRouter = { invalidate: async () => {}, navigate: async () => {} };
await mock.module("@tanstack/react-router", () => ({
  ...router,
  useRouter: () => testRouter,
}));
const bridge = {
  connect: async (_input: { organizationId: string | null }) => {},
  disconnect: async () => {},
  watchPresence: async (_input: { actorIds: string[] }) => {},
  onEvent: () => () => {},
};
const bridges = { ...(await import("@/lib/desktop/bridges")) };
await mock.module("@/lib/desktop/bridges", () => ({
  ...bridges,
  realtimeBridge: () => bridge,
}));
await mock.module("@/lib/realtime/relay", () => ({
  createRealtimeRelaySource: () => ({ send: () => {}, close: () => {} }),
}));
await mock.module("@/queries/realtime/cache", () => ({
  createRealtimeCache: () => ({
    receive: async () => {},
    reconcile: async () => {},
    forbidden: async () => {},
    dispose: () => {},
  }),
}));

const sounds = { stopAll: () => {} };
await mock.module("@/components/meetings/sounds", () => ({
  useMeetingSounds: () => sounds,
}));
const meetingChannel = {
  ...(await import("@/components/meetings/window/meeting-window-channel")),
};
let channelOpens = 0;
let windowOpens = 0;
let windowFocuses = 0;
await mock.module("@/components/meetings/window/meeting-window-channel", () => ({
  ...meetingChannel,
  openMeetingWindowChannel: () => {
    channelOpens++;
    return { post: () => {}, close: () => {} };
  },
  openMeetingWindow: () => {
    windowOpens++;
    return { closed: false, focus: () => windowFocuses++ };
  },
}));

const { RealtimeConnection } = await import("./realtime-connection");
const { PresenceContext, useActorPresence } = await import("@/components/presence/use-presence");
const { MeetingWorkspaceProvider } =
  await import("@/components/meetings/meeting-workspace-provider");
const { useMeetingWorkspace } = await import("@/components/meetings/meeting-context");

const clients = new Set<QueryClient>();
afterEach(() => {
  for (const client of clients) client.clear();
  clients.clear();
});

function fixture() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.add(client);
  channelOpens = 0;
  windowOpens = 0;
  windowFocuses = 0;
  let mounts = 0;
  const readAccount = mock(async () => "account");
  let presence: ContextType<typeof PresenceContext>;
  let meeting: MeetingWorkspaceContextValue | null = null;
  function Shell() {
    presence = useContext(PresenceContext);
    meeting = useMeetingWorkspace();
    const actors = useActorPresence(["actor"]);
    useEffect(() => {
      mounts++;
    }, []);
    useQuery({
      queryKey: ["account-shell"],
      queryFn: readAccount,
      staleTime: 0,
    });
    return <p>{actors.actor ?? "unknown"}</p>;
  }
  function App({
    organizationId,
    userId = "user",
  }: {
    organizationId: string | null;
    userId?: string;
  }) {
    return (
      <QueryClientProvider client={client}>
        <RealtimeConnection userId={userId} organizationId={organizationId}>
          <MeetingWorkspaceProvider key={userId} userId={userId}>
            <Shell />
          </MeetingWorkspaceProvider>
        </RealtimeConnection>
      </QueryClientProvider>
    );
  }
  const view = render(<App organizationId="a" />);
  return {
    client,
    view,
    switchTo: (organizationId: string | null, userId = "user") =>
      view.rerender(<App organizationId={organizationId} userId={userId} />),
    presence: () => presence!,
    meeting: () => meeting!,
    costs: () => ({ mounts, accountReads: readAccount.mock.calls.length, channelOpens }),
  };
}

test("organization changes preserve account shell work, but changing user resets it", async () => {
  const f = fixture();
  try {
    await waitFor(() => expect(f.costs().accountReads).toBe(1));
    for (const organizationId of ["b", null, "a"]) {
      await act(async () => f.switchTo(organizationId));
    }
    expect(f.costs()).toEqual({ mounts: 1, accountReads: 1, channelOpens: 1 });
    await act(async () => f.switchTo("a", "other-user"));
    expect(f.costs()).toEqual({ mounts: 2, accountReads: 2, channelOpens: 2 });
  } finally {
    f.view.unmount();
  }
});

test("switching presence scope clears old actors and ignores late events from the old scope", async () => {
  const f = fixture();
  try {
    const old = f.presence().subscription;
    await act(async () => {
      old.receive({ type: "ready", version: 1 });
      old.receive({
        type: "presence",
        version: 1,
        organizationId: "a",
        entries: [["actor", "active"]],
      });
    });
    await waitFor(() => expect(f.view.getByText("active")).toBeTruthy());
    await act(async () => f.switchTo("b"));
    expect(f.view.getByText("unknown")).toBeTruthy();
    const next = f.presence().subscription;
    expect(next).not.toBe(old);
    await act(async () => {
      old.receive({
        type: "presence",
        version: 1,
        organizationId: "a",
        entries: [["actor", "away"]],
      });
      next.receive({ type: "ready", version: 1 });
      next.receive({
        type: "presence",
        version: 1,
        organizationId: "a",
        entries: [["actor", "away"]],
      });
    });
    expect(f.client.getQueryData(queryKeys.presenceSnapshot("a"))).toEqual({});
    expect(f.view.getByText("unknown")).toBeTruthy();
    await act(async () =>
      next.receive({
        type: "presence",
        version: 1,
        organizationId: "b",
        entries: [["actor", "away"]],
      }),
    );
    await waitFor(() => expect(f.view.getByText("away")).toBeTruthy());
    await act(async () => f.switchTo(null));
    expect(f.presence()).toBeNull();
    expect(f.view.getByText("unknown")).toBeTruthy();
    expect(f.client.getQueryData(queryKeys.presenceSnapshot("b"))).toEqual({});
    await act(async () => f.switchTo("a"));
    expect(f.presence().subscription).not.toBe(old);
    expect(f.view.getByText("unknown")).toBeTruthy();
  } finally {
    f.view.unmount();
  }
});

test("an open meeting still blocks a different workspace meeting after switching", async () => {
  const f = fixture();
  // SAFETY: Opening a window only reads the conversation ID, not its other metadata.
  const conversation = { id: "conversation" } as Parameters<
    MeetingWorkspaceContextValue["openMeeting"]
  >[1];
  try {
    await act(async () => f.meeting().openMeeting("a", conversation));
    expect(windowOpens).toBe(1);
    await act(async () => f.switchTo("b"));
    expect(f.meeting().selection).toEqual({
      organizationId: "a",
      conversationId: "conversation",
      threadId: undefined,
    });
    await act(async () => f.meeting().openMeeting("b", conversation));
    expect(windowOpens).toBe(1);
    await act(async () => f.meeting().openMeeting("a", conversation));
    expect(windowFocuses).toBe(1);
  } finally {
    f.view.unmount();
  }
});
