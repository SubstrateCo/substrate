import "@/components/test-support";
import { compatibilityPolicy } from "@substrate/contracts/compatibility";

import type { Message } from "@/api/messaging/requests";
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import { act, fireEvent, render, waitFor } from "@testing-library/react";
import { afterAll, expect, mock, spyOn, test } from "bun:test";

// Keep the real stream, query options, HTTP client and list edge-loading effects.
// Row presentation does not affect the history request budget.
await mock.module("./item/message-item", () => ({
  MessageItem: ({ message }: { message: Message }) => <article>{message.body}</article>,
}));

let transport: (url: URL) => Promise<Response>;
const fetchTransport: typeof globalThis.fetch = Object.assign(
  (input: Parameters<typeof globalThis.fetch>[0]) =>
    transport(new URL(input instanceof Request ? input.url : input, "http://localhost:3000")),
  { preconnect: globalThis.fetch.preconnect },
);
const fetch = spyOn(globalThis, "fetch").mockImplementation(fetchTransport);
afterAll(() => fetch.mockRestore());

const { AppQueryClient, queryDefaults } = await import("@/queries/defaults");
const { compatibility } = await import("@/api/compatibility/client");
const { messagesQueryOptions } = await import("@/queries/messaging/options");
const { unreadCountsOptions, useOpeningUnread } =
  await import("@/queries/messaging/unread/read-state");
const { useMessageStream } = await import("./use-message-history");
const { MessageList } = await import("./list/message-list");
const { appProviders } = await import("@/components/test-support");
const response = (data: Message[]) => Response.json({ success: true, data });
const failed = () =>
  Response.json(
    { success: false, error: { code: "INTERNAL_ERROR", message: "History failed" } },
    { status: 500 },
  );

function message(conversationId: string, index: number): Message {
  return {
    id: `${conversationId}-${index}`,
    conversationId,
    body: `${conversationId} message ${index}`,
    authorName: "Member",
    authorActorEntityId: "member",
    authorType: "human",
    authorExternal: false,
    authorImage: null,
    authorAvatar: null,
    authorProvider: null,
    createdAt: new Date(Date.UTC(2026, 11, 7, 9, index)).toISOString(),
    threadId: null,
    replyCount: 0,
    hasLiveReplies: false,
    reactions: [],
    editedAt: null,
    deletedAt: null,
    settledAt: null,
    settledByName: null,
    attachments: [],
    canModify: false,
    originTurnId: null,
  };
}

function Conversation({ id }: { id: string }) {
  const opening = useOpeningUnread("org", id);
  const stream = useMessageStream({
    organizationId: "org",
    conversationId: id,
    aroundMessageId: opening.messageId ?? undefined,
    readReady: opening.ready,
  });
  return (
    <MessageList
      conversationId={id}
      messages={stream.rows}
      history={stream.history}
      firstUnreadMessageId={opening.messageId}
      positionReady={opening.ready && !stream.messages.isPlaceholderData}
    />
  );
}

const schedule = gen.record({
  latestFirst: gen.constantFrom(false, true),
  viewportHeight: gen.constantFrom(240, 480),
  count: gen.int(1, 4),
});

propTest(
  "conversation switch preserves messages and bounds history attempts across completion schedules",
  { seed: 20270101, maxRuns: 16, timeout: 60_000 },
  property(schedule, async ({ latestFirst, viewportHeight, count }) => {
    const rows = Array.from({ length: count }, (_, index) => message("other", index));
    const f = await edgeFixture({ rows, viewportHeight });
    try {
      await waitFor(() => expect(f.attempts).toContain("latest"));
      if (latestFirst) {
        await act(async () => f.gates.latest.resolve(response(rows)));
        await waitFor(() => expect(f.client.getQueryState(f.latestKey)?.status).toBe("success"));
      }
      await waitFor(() => expect(f.attempts).toContain("around"));
      await act(async () => f.gates.around.resolve(response(rows.slice(0, 1))));
      await waitFor(() => expect(f.view.getByText(rows[0]!.body)).toBeDefined());
      if (!latestFirst) {
        // Let the real list measure the loaded unread window before the latest page arrives.
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 0));
        });
        await act(async () => f.gates.latest.resolve(response(rows)));
      }
      await waitFor(() => expect(f.client.isFetching()).toBe(0));
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      expect(f.view.getAllByRole("article").map((node) => node.textContent)).toEqual(
        rows.map((row) => row.body),
      );
      expect(f.view.queryByText("open message 0")).toBeNull();
      const appended = message("other", count);
      await act(async () => f.client.setQueryData(f.latestKey, [...rows, appended]));
      await waitFor(() =>
        expect(f.view.getAllByRole("article").map((node) => node.textContent)).toEqual(
          [...rows, appended].map((row) => row.body),
        ),
      );
      // Count transport attempts, not just successful or still-active queries.
      expect(f.attempts.toSorted()).toEqual(["around", "latest"]);
    } finally {
      f.close();
    }
  })
    .example([{ latestFirst: false, viewportHeight: 480, count: 2 }])
    .example([{ latestFirst: true, viewportHeight: 480, count: 2 }]),
);

async function edgeFixture({
  rows = [message("other", 0), message("other", 1)],
  cachedLatest,
  viewportHeight = 400,
}: { rows?: Message[]; cachedLatest?: Message[]; viewportHeight?: number } = {}) {
  const client = new AppQueryClient({ defaultOptions: { queries: queryDefaults } });
  const Providers = await appProviders({
    client,
    scope: { organizationId: "org", userId: "viewer" },
  });
  const gates = {
    latest: Promise.withResolvers<Response>(),
    around: Promise.withResolvers<Response>(),
    after: Promise.withResolvers<Response>(),
  };
  gates.after.resolve(response([]));
  const attempts: string[] = [];
  transport = async (url) => {
    if (url.pathname === "/api/compatibility") return Response.json(compatibilityPolicy);
    if (url.pathname.endsWith("/context/message-page")) return response([]);
    if (!url.pathname.endsWith("/messaging/messages"))
      throw new Error(`Unexpected request: ${url.pathname}`);
    let cursor: keyof typeof gates = "latest";
    if (url.searchParams.has("aroundMessageId")) cursor = "around";
    else if (url.searchParams.has("startAfterMessageId")) cursor = "after";
    attempts.push(cursor);
    return gates[cursor].promise;
  };
  await compatibility.check();
  const height = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientHeight");
  Object.defineProperty(HTMLElement.prototype, "clientHeight", {
    configurable: true,
    get: () => viewportHeight,
  });
  client.setQueryData(unreadCountsOptions("org").queryKey, [
    {
      conversationId: "other",
      unreadCount: rows.length,
      mentionCount: 0,
      badgeCount: rows.length,
      firstUnreadMessageId: rows[0]!.id,
      unreadReplyThreadIds: [],
    },
  ]);
  const latestKey = messagesQueryOptions("org", "other").queryKey;
  if (cachedLatest) client.setQueryData(latestKey, cachedLatest);
  client.setQueryData(messagesQueryOptions("org", "open").queryKey, [message("open", 0)]);
  const pane = (id: string) => (
    <Providers>
      <Conversation key={id} id={id} />
    </Providers>
  );
  const view = render(pane("open"));
  expect(view.getByText("open message 0")).toBeDefined();
  view.rerender(pane("other"));
  return {
    client,
    latestKey,
    view,
    gates,
    attempts,
    close() {
      for (const gate of Object.values(gates)) gate.resolve(response([]));
      view.unmount();
      view.container.remove();
      client.clear();
      if (height) Object.defineProperty(HTMLElement.prototype, "clientHeight", height);
      else Reflect.deleteProperty(HTMLElement.prototype, "clientHeight");
    },
  };
}

test("message history retries the initial latest failure without paging past retained rows", async () => {
  const f = await edgeFixture();
  const rows = [message("other", 0), message("other", 1)];
  try {
    await act(async () => {
      f.gates.around.resolve(response(rows.slice(0, 1)));
      f.gates.latest.resolve(failed());
    });
    await waitFor(() => expect(f.view.getByRole("button", { name: "Try again" })).toBeDefined());
    expect(f.view.getAllByRole("article").map((node) => node.textContent)).toEqual(
      rows.slice(0, 1).map((row) => row.body),
    );
    expect(f.attempts.toSorted()).toEqual(["around", "latest"]);
    f.gates.latest = Promise.withResolvers<Response>();
    fireEvent.click(f.view.getByRole("button", { name: "Try again" }));
    await act(async () => f.gates.latest.resolve(response(rows)));
    await waitFor(() => expect(f.client.isFetching()).toBe(0));
    expect(f.view.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(f.attempts.toSorted()).toEqual(["around", "latest", "latest"]);
    expect(f.view.getAllByRole("article").map((node) => node.textContent)).toEqual(
      rows.map((row) => row.body),
    );
  } finally {
    f.close();
  }
});

test("message history fills a true gap during a background latest refresh and retries a newer failure", async () => {
  const rows = [message("other", 0), message("other", 1), message("other", 2)];
  const f = await edgeFixture({ cachedLatest: rows.slice(-1) });
  try {
    f.gates.after = Promise.withResolvers<Response>();
    const refreshing = f.client.refetchQueries({ queryKey: f.latestKey, exact: true });
    await act(async () => f.gates.around.resolve(response(rows.slice(0, 1))));
    await waitFor(() => expect(f.attempts).toContain("after"));
    expect(f.client.getQueryState(f.latestKey)?.fetchStatus).toBe("fetching");
    await act(async () => f.gates.after.resolve(failed()));
    await waitFor(() => expect(f.view.getByRole("button", { name: "Try again" })).toBeDefined());
    expect(f.view.getByText(rows[0]!.body)).toBeDefined();
    f.gates.after = Promise.withResolvers<Response>();
    fireEvent.click(f.view.getByRole("button", { name: "Try again" }));
    await act(async () => f.gates.after.resolve(response(rows.slice(1))));
    await waitFor(() =>
      expect(f.view.getAllByRole("article").map((node) => node.textContent)).toEqual(
        rows.map((row) => row.body),
      ),
    );
    expect(f.client.getQueryState(f.latestKey)?.fetchStatus).toBe("fetching");
    expect(f.attempts.filter((cursor) => cursor === "after")).toHaveLength(2);
    await act(async () => {
      f.gates.latest.resolve(response(rows.slice(-1)));
      await refreshing;
    });
    expect(f.view.queryByRole("button", { name: "Try again" })).toBeNull();
  } finally {
    f.close();
  }
});
