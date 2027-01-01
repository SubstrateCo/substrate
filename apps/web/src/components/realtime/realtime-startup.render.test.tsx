import "@/components/test-support";
import type { RealtimeUpdate } from "@substrate/contracts/realtime";

import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";

import { StrictMode } from "react";

import { queryKeys } from "@/queries/keys";
import { realtimeHealth } from "@/queries/realtime/health";
import { coveredReady, testChange } from "@/queries/realtime/test-support";
import { act, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";

const router = { ...(await import("@tanstack/react-router")) };
await mock.module("@tanstack/react-router", () => ({
  ...router,
  useRouter: () => testRouter,
}));
const testRouter = { invalidate: async () => {} };
const listeners = new Set<(event: RealtimeUpdate) => void>();
const bridge = {
  connect: async (_input: { organizationId: string | null }) => {},
  disconnect: async () => {},
  watchPresence: async (_input: { actorIds: string[] }) => {},
  onEvent(listener: (event: RealtimeUpdate) => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};
const bridges = { ...(await import("@/lib/desktop/bridges")) };
await mock.module("@/lib/desktop/bridges", () => ({
  ...bridges,
  realtimeBridge: () => bridge,
}));
await mock.module("@/lib/realtime/relay", () => ({
  createRealtimeRelaySource: () => ({ send: () => {}, close: () => {} }),
}));

let time = 100;
const caches = { ...(await import("@/queries/realtime/cache")) };
await mock.module("@/queries/realtime/cache", () => ({
  ...caches,
  createRealtimeCache: (options: Parameters<typeof caches.createRealtimeCache>[0]) =>
    caches.createRealtimeCache({ ...options, now: () => time }),
}));
const { RealtimeConnection } = await import("./realtime-connection");
beforeEach(() => {
  time = 100;
});
afterEach(() => {
  mock.restore();
});

function fixture({ strict = false, pending = false } = {}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  const earlier = Promise.withResolvers<{ id: string; body: string; threadId: null }[]>();
  const signals: { organizationId: string; signal: AbortSignal }[] = [];
  let pendingUsed = false;
  let unreadCount = 1;
  let body = "Initial message";
  const unread = mock(async () => [{ conversationId: "conversation", unreadCount }]);
  const messages = mock(async (organizationId: string, signal: AbortSignal) => {
    signals.push({ organizationId, signal });
    if (pending && organizationId === "a" && !pendingUsed) {
      pendingUsed = true;
      return earlier.promise;
    }
    return [{ id: "message", body, threadId: null }];
  });
  function Messages({ organizationId }: { organizationId: string }) {
    const counts = useQuery({
      queryKey: queryKeys.messageUnread(organizationId),
      queryFn: unread,
    });
    const history = useQuery({
      queryKey: queryKeys.messages(organizationId, "conversation"),
      queryFn: ({ signal }) => messages(organizationId, signal),
    });
    return (
      <p>
        {organizationId}:{counts.data?.[0]?.unreadCount}:{history.data?.[0]?.body}
      </p>
    );
  }
  function App({ organizationId }: { organizationId: string }) {
    return (
      <QueryClientProvider client={client}>
        <RealtimeConnection userId="user" organizationId={organizationId}>
          <Messages organizationId={organizationId} />
        </RealtimeConnection>
      </QueryClientProvider>
    );
  }
  const tree = (organizationId: string) => {
    const app = <App organizationId={organizationId} />;
    return strict ? <StrictMode>{app}</StrictMode> : app;
  };
  const view = render(tree("a"));
  const emitReady = (ageMs: number) => {
    time = 200;
    for (const listener of listeners) {
      listener({ type: "status", status: "connected" });
      listener(
        coveredReady({
          changes: [
            {
              ...testChange({
                domain: "messaging",
                scope: "messages",
                conversationId: "conversation",
                messageId: "message",
                threadId: null,
              }),
              organizationId: "a",
              ageMs,
            },
          ],
        }),
      );
    }
  };
  return {
    client,
    view,
    signals,
    unread,
    messages,
    change() {
      unreadCount = 2;
      body = "Updated message";
    },
    switchTo: () => view.rerender(tree("b")),
    emitReady,
    async ready(ageMs: number) {
      await act(async () => {
        emitReady(ageMs);
      });
      await waitFor(() => expect(realtimeHealth.isLive("a")).toBe(true));
    },
    close() {
      view.unmount();
      earlier.resolve([{ id: "message", body: "Late private message", threadId: null }]);
      client.clear();
    },
    finishEarlier: () =>
      earlier.resolve([{ id: "message", body: "Late private message", threadId: null }]),
  };
}

describe("Realtime startup", () => {
  for (const strict of [false, true])
    test(`covered child reads are not repeated at ready${strict ? " in StrictMode" : ""}`, async () => {
      const f = fixture({ strict });
      try {
        await waitFor(() => expect(f.view.getByText("a:1:Initial message")).toBeTruthy());
        const before = {
          unread: f.unread.mock.calls.length,
          messages: f.messages.mock.calls.length,
        };
        await f.ready(150);
        expect(f.view.getByText("a:1:Initial message")).toBeTruthy();
        expect({
          unread: f.unread.mock.calls.length,
          messages: f.messages.mock.calls.length,
        }).toEqual(before);
      } finally {
        f.close();
      }
      expect(listeners.size).toBe(0);
      expect(realtimeHealth.isOpen("a")).toBe(false);
    });

  test("ready still refreshes child reads when replay names a newer change", async () => {
    const f = fixture();
    try {
      await waitFor(() => expect(f.view.getByText("a:1:Initial message")).toBeTruthy());
      f.change();
      await f.ready(50);
      await waitFor(() => expect(f.view.getByText("a:2:Updated message")).toBeTruthy());
      expect(f.unread).toHaveBeenCalledTimes(2);
      expect(f.messages).toHaveBeenCalledTimes(2);
    } finally {
      f.close();
    }
  });

  for (const newer of [false, true])
    test(`a pending child read ${newer ? "refreshes for a newer change" : "completes without another request when covered"}`, async () => {
      const f = fixture({ pending: true });
      try {
        await waitFor(() => expect(f.messages).toHaveBeenCalledTimes(1));
        if (newer) f.change();
        await act(async () => {
          f.emitReady(newer ? 50 : 150);
          f.finishEarlier();
        });
        await waitFor(() => expect(realtimeHealth.isLive("a")).toBe(true));
        const shown = newer ? "a:2:Updated message" : "a:1:Late private message";
        await waitFor(() => expect(f.view.getByText(shown)).toBeTruthy());
        expect(f.messages).toHaveBeenCalledTimes(newer ? 2 : 1);
        expect(f.unread).toHaveBeenCalledTimes(newer ? 2 : 1);
      } finally {
        f.close();
      }
    });

  test("workspace cleanup cancels old private reads and ignores late connection events", async () => {
    const f = fixture({ pending: true });
    try {
      await waitFor(() => expect(f.messages).toHaveBeenCalledTimes(1));
      const oldListener = [...listeners][0]!;
      await act(async () => f.switchTo());
      await waitFor(() => expect(f.view.getByText("b:1:Initial message")).toBeTruthy());
      expect(f.signals.find((entry) => entry.organizationId === "a")?.signal.aborted).toBe(true);
      await act(async () => {
        oldListener({ ...testChange({ domain: "access" }), organizationId: "a" });
        f.finishEarlier();
      });
      expect(f.view.getByText("b:1:Initial message")).toBeTruthy();
      expect(f.client.getQueryData(queryKeys.messages("a", "conversation"))).toBeUndefined();
      expect(
        f.messages.mock.calls.filter(([organizationId]) => organizationId === "b"),
      ).toHaveLength(1);
    } finally {
      f.close();
    }
    expect(listeners.size).toBe(0);
  });
});
