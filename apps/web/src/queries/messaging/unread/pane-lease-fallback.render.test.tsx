import "@/components/test-support";
import { compatibilityPolicy } from "@substrate/contracts/compatibility";
import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { QueryClient, QueryClientProvider, QueryObserver } from "@tanstack/react-query";

import { act, render } from "@testing-library/react";
import { afterAll, expect, spyOn, test, vi } from "bun:test";

type Read = {
  organizationId: string;
  conversationId: string;
  messageId: string;
  threadId?: string;
  viewing: boolean;
  renewal?: boolean;
};
let transport: (url: URL, init?: RequestInit) => Promise<Response>;
const fetch = spyOn(globalThis, "fetch").mockImplementation(
  Object.assign(
    (input: Parameters<typeof globalThis.fetch>[0], init?: RequestInit) =>
      transport(
        new URL(input instanceof Request ? input.url : input, "http://localhost:3000"),
        init,
      ),
    { preconnect: globalThis.fetch.preconnect },
  ),
);
afterAll(() => fetch.mockRestore());

const { compatibility } = await import("@/api/compatibility/client");
const { realtimeHealth } = await import("@/queries/realtime/health");
const { realtimeViewing } = await import("@/queries/realtime/viewing");
const { queryKeys } = await import("@/queries/keys");
const { useConversationRead } = await import("./read-state");

const response = (moved = false) =>
  Response.json({ success: true, data: { read: true, moved, cleared: false } });

function Pane({ threadId, messageId }: { threadId?: string; messageId?: string }) {
  useConversationRead("org", "conversation", messageId, threadId);
  return null;
}

for (const { exit, remove, fallback } of [
  { exit: "initial", remove: false, fallback: "timeout" },
  { exit: "initial", remove: true, fallback: "timeout" },
  { exit: "initial", remove: true, fallback: "sync" },
  { exit: "renewal", remove: false, fallback: "timeout" },
  { exit: "renewal", remove: true, fallback: "disconnect" },
] as const)
  test(`pane ${remove ? "removal" : "hide"} during ${exit} POST preserves lease ordering (${fallback})`, async () => {
    vi.useFakeTimers();
    const focused = spyOn(document, "hasFocus").mockReturnValue(true);
    const visibility = Object.getOwnPropertyDescriptor(document, "visibilityState");
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    const client = new QueryClient({
      defaultOptions: { queries: { staleTime: Infinity, retry: false } },
    });
    const initial = Promise.withResolvers<Response>();
    const renewal = Promise.withResolvers<Response>();
    const refresh = Promise.withResolvers<never[]>();
    const reads: Read[] = [];
    let unreadRefreshes = 0;
    let otherWorkspaceRefreshes = 0;
    let held: { conversationId: string; threadId?: string }[] = [];
    const connection = realtimeHealth.open("org");
    connection.update({ socket: "connected" });
    const unbind = realtimeViewing.bind("org", (views) => {
      held = views;
    });
    const loadUnread = () => {
      unreadRefreshes++;
      return refresh.promise;
    };
    const loadOtherUnread = async () => {
      otherWorkspaceRefreshes++;
      return [];
    };
    const stops = [
      new QueryObserver(client, {
        queryKey: queryKeys.messageUnread("org"),
        initialData: [],
        queryFn: loadUnread,
      }).subscribe(() => {}),
      new QueryObserver(client, {
        queryKey: queryKeys.messageUnread("other-org"),
        initialData: [],
        queryFn: loadOtherUnread,
      }).subscribe(() => {}),
    ];
    const targetView = {
      conversationId: "conversation",
      threadId: "thread",
    };
    const otherView = {
      conversationId: "conversation",
    };
    transport = async (url, init) => {
      if (url.pathname === "/api/compatibility") return Response.json(compatibilityPolicy);
      if (!url.pathname.endsWith("/messaging/read") || init?.method !== "POST")
        throw new Error(`Unexpected request: ${url.pathname}`);
      const read: Read = await new Response(init.body).json();
      reads.push(read);
      if (read.threadId === "thread" && read.viewing)
        return read.renewal ? renewal.promise : initial.promise;
      return response();
    };
    await compatibility.check();
    const panes = (ending = false) => (
      <QueryClientProvider client={client}>
        {(!ending || !remove) && (
          <Pane key="target" threadId="thread" messageId={ending ? undefined : "target"} />
        )}
        <Pane key="other" messageId="other" />
      </QueryClientProvider>
    );
    const view = render(panes());
    const settle = (ms = 0) =>
      act(async () => {
        // Each jump crosses at most one lease tick. No intermediate polling is needed.
        await advanceTimersAsync(ms, Math.max(ms, 1));
      });
    const targetReads = () => reads.filter((read) => read.threadId === "thread");
    const targetOperations = () =>
      targetReads().map(({ viewing, renewal }) => ({ viewing, renewal }));
    try {
      await settle();
      // The other pane progresses independently; this pane cannot hold before its POST commits.
      expect(held).toEqual([otherView]);
      expect(targetReads()).toEqual([
        {
          organizationId: "org",
          conversationId: "conversation",
          messageId: "target",
          threadId: "thread",
          viewing: true,
        },
      ]);
      if (exit === "initial") {
        view.rerender(panes(true));
        await settle();
        expect(held).toEqual([otherView]);
        expect(targetReads()).toHaveLength(1);
      }
      await act(async () => initial.resolve(response(true)));
      await settle();
      expect(unreadRefreshes).toBe(0);
      if (exit === "initial") {
        // The release waits for the write, but not for the deferred fallback.
        expect(held).toEqual([otherView]);
        expect(targetOperations()).toEqual([
          { viewing: true, renewal: undefined },
          { viewing: false, renewal: undefined },
        ]);
      } else {
        expect(held).toEqual([otherView, targetView]);
      }

      if (fallback === "timeout") {
        await settle(249);
        expect(unreadRefreshes).toBe(0);
        await settle(1);
      } else {
        await settle(249);
        connection.update(fallback === "sync" ? { health: "fresh" } : { socket: "disconnected" });
        await settle();
      }
      expect(unreadRefreshes).toBe(fallback === "sync" ? 0 : 1);
      if (exit === "renewal") {
        // The regular 30 s renewal must run while the fallback remains unresolved.
        await settle(30_000);
        expect(targetOperations()).toEqual([
          { viewing: true, renewal: undefined },
          { viewing: true, renewal: true },
        ]);
        view.rerender(panes(true));
        await settle();
        expect(held).toEqual([otherView, targetView]);
        expect(targetReads()).toHaveLength(2);
        await act(async () => renewal.resolve(response()));
        await settle();
      } else {
        await settle(30_000);
      }
      expect(held).toEqual([otherView]);
      expect(targetOperations()).toEqual([
        { viewing: true, renewal: undefined },
        ...(exit === "renewal" ? [{ viewing: true, renewal: true }] : []),
        { viewing: false, renewal: undefined },
      ]);
      expect(targetReads().every((read) => read.messageId === "target")).toBe(true);
      expect(reads.filter((read) => !read.threadId).every((read) => read.viewing)).toBe(true);
      expect(unreadRefreshes).toBe(fallback === "sync" ? 0 : 1);
      expect(otherWorkspaceRefreshes).toBe(0);
      expect(client.getQueryState(queryKeys.messageUnread("org"))?.fetchStatus).toBe(
        fallback === "sync" ? "idle" : "fetching",
      );
    } finally {
      initial.resolve(response());
      renewal.resolve(response());
      refresh.resolve([]);
      view.unmount();
      await settle();
      view.container.remove();
      unbind();
      connection.close();
      for (const stop of stops) stop();
      client.clear();
      focused.mockRestore();
      if (visibility) Object.defineProperty(document, "visibilityState", visibility);
      else Reflect.deleteProperty(document, "visibilityState");
      vi.useRealTimers();
    }
  });
