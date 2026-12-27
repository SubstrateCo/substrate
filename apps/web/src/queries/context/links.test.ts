import { QueryClient, QueryObserver } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { queryAt } from "../test-support";
import { appendedMessages, messageContextChanged } from "./empty-context";
import {
  messagePageCache,
  messagePageOptions,
  messageLocationOptions,
  messageTargetCache,
  recordLabelsCache,
  recordLabelsOptions,
  relatedContextCache,
} from "./links";
import type { getMessagePage, MessagePageContext } from "@/api/context/links";
import * as requests from "@/api/context/links";
import { expect, spyOn, test } from "bun:test";

const taskLink = (messageId: string, title: string): MessagePageContext["links"][number] => ({
  entityId: `task-${messageId}`,
  entityType: "task",
  title,
  location: null,
  locationTitle: null,
  status: null,
  purpose: "association",
  canRemove: true,
  statusName: null,
});

const pageRow = (messageId: string, title = messageId): MessagePageContext => ({
  messageId,
  messaging: [],
  links: [taskLink(messageId, title)],
  people: [],
  agents: [],
});

const fakeMessagePageServer = (row = (id: string) => pageRow(id)) => {
  const requests: string[][] = [];
  const getPage: typeof getMessagePage = async ({ data }) => {
    requests.push(data.messageIds);
    return data.messageIds.map(row);
  };
  const page = (conversationId: string, messageIds: string[]) =>
    messagePageOptions("org", conversationId, messageIds, getPage);
  return { requests, page };
};

test.each([1, 50, 51, 100])(
  "record label lookup resolves %i distinct targets once within the 50-ID request limit",
  async (count) => {
    const ids = Array.from({ length: count }, (_, index) => `record-${index}`);
    const batches: string[][] = [];
    const lookup = spyOn(requests, "getRecordLabels").mockImplementation(async ({ data }) => {
      batches.push(data.ids);
      if (data.ids.length > 50) throw new Error("Too many reference targets");
      return data.ids.map((id) => ({
        id,
        type: "task" as const,
        title: `Title ${id}`,
        location: null,
        conversationId: null,
      }));
    });
    const client = new QueryClient();
    try {
      const labels = await client.query(recordLabelsOptions("org", [...ids, ids[0]!]));
      expect(labels.map((label) => label.id)).toEqual(ids.toSorted());
      expect(labels.at(-1)?.title).toBe(`Title ${ids.toSorted().at(-1)}`);
      expect(batches).toHaveLength(Math.ceil(count / 50));
      expect(batches.flat()).toEqual(ids.toSorted());
    } finally {
      lookup.mockRestore();
      client.clear();
    }
  },
);

test("record label lookup exposes a failed later batch instead of publishing partial labels", async () => {
  const ids = Array.from({ length: 51 }, (_, index) => `record-${index}`);
  let batch = 0;
  const lookup = spyOn(requests, "getRecordLabels").mockImplementation(async () => {
    if (++batch === 2) throw new Error("Second batch unavailable");
    return [];
  });
  const client = new QueryClient();
  const options = recordLabelsOptions("org", ids);
  try {
    let failure;
    try {
      await client.query(options);
    } catch (error) {
      failure = error;
    }
    expect(failure).toEqual(new Error("Second batch unavailable"));
    expect(client.getQueryState(options.queryKey)?.status).toBe("error");
    expect(client.getQueryData(options.queryKey)).toBeUndefined();
  } finally {
    lookup.mockRestore();
    client.clear();
  }
});

test("a later lookup resolves a message that moved again instead of reusing its previous location", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  const first = { conversationId: "first-destination", threadId: "root" };
  const second = { conversationId: "second-destination", threadId: "root" };
  const lookup = spyOn(requests, "getMessageLocation")
    .mockResolvedValueOnce(first)
    .mockResolvedValueOnce(second);
  try {
    const options = messageLocationOptions("org", "reply");
    const resolved = [await client.query(options), await client.query(options)];
    expect(resolved).toEqual([first, second]);
    expect(lookup).toHaveBeenCalledTimes(2);
  } finally {
    lookup.mockRestore();
    client.clear();
  }
});

test("100 arrivals retain at most six rolling context windows without rereading older links", async () => {
  const client = new QueryClient();
  const { requests, page } = fakeMessagePageServer();
  const ids = Array.from({ length: 150 }, (_, i) => `m${i}`);
  try {
    for (let i = 0; i <= 100; i++) {
      const window = ids.slice(i, i + 50);
      const rows = await client.query(page("conversation", window));
      expect(rows.map((row) => row.messageId)).toEqual(window);
    }
    const pages = client
      .getQueryCache()
      .findAll({ queryKey: queryKeys.messagePages("org", "conversation") });
    const older = await client.query(page("conversation", ids.slice(12, 61)));
    expect(older.map((row) => row.links[0]?.title)).toEqual(ids.slice(12, 61));
    expect(requests.flat()).toEqual(ids);
    expect(pages.length).toBeLessThanOrEqual(6);
  } finally {
    client.clear();
  }
});

test("a shared thread window remains subscribed and refetches when its links change", async () => {
  const client = new QueryClient();
  let title = "First";
  const { page } = fakeMessagePageServer((id) => pageRow(id, title));
  const thread = page("conversation", ["b", "c"]);
  await client.query(page("conversation", ["a", "b"]));
  await client.query(thread);
  const observer = new QueryObserver(client, { ...thread, staleTime: Infinity });
  const stop = observer.subscribe(() => {});
  try {
    await client.query(page("conversation", ["c", "d"]));
    await client.query(page("conversation", ["b", "c", "d", "e"]));
    title = "Changed";
    await client.invalidateQueries({ queryKey: thread.queryKey, exact: true });
    expect(observer.getCurrentResult().data?.map((row) => row.links[0]?.title)).toEqual([
      "Changed",
      "Changed",
    ]);
  } finally {
    stop();
    client.clear();
  }
});

test("a new message's context page requests only the IDs no cached page covers", async () => {
  const client = new QueryClient();
  const { requests, page } = fakeMessagePageServer();
  try {
    await client.query(page("conversation", ["a", "b"]));
    const after = await client.query(page("conversation", ["a", "b", "c"]));
    expect(requests).toEqual([["a", "b"], ["c"]]);
    expect(after.map((row) => row.messageId)).toEqual(["a", "b", "c"]);
  } finally {
    client.clear();
  }
});

const emptyRow = (messageId: string) => ({
  messageId,
  messaging: [],
  links: [],
  people: [],
  agents: [],
});

test("a new message appended without a reference token shows empty context without a request", async () => {
  const client = new QueryClient();
  const { requests, page } = fakeMessagePageServer();
  try {
    await client.query(page("conversation", ["a", "b"]));
    appendedMessages(client, [
      { id: "c", body: "plain" },
      { id: "d", body: `@[task:${crypto.randomUUID()}] mentioned` },
    ]);
    const after = await client.query(page("conversation", ["a", "b", "c", "d"]));
    expect(requests).toEqual([["a", "b"], ["d"]]);
    expect(after).toEqual([pageRow("a"), pageRow("b"), emptyRow("c"), pageRow("d")]);
    await client.query({ ...page("conversation", ["a", "b", "c", "d"]), staleTime: 0 });
    expect(requests.at(-1)).toEqual(["a", "b", "c", "d"]);
  } finally {
    client.clear();
  }
});

test("a context change that names a new message, before or after it is appended, reads it", async () => {
  const client = new QueryClient();
  const { requests, page } = fakeMessagePageServer();
  try {
    messageContextChanged(client, "early");
    appendedMessages(client, [
      { id: "early", body: "plain" },
      { id: "late", body: "plain" },
      { id: "missed", body: "plain" },
    ]);
    messageContextChanged(client, "late");
    await client.query(page("conversation", ["early", "late"]));
    expect(requests).toEqual([["early", "late"]]);
    messageContextChanged(client);
    await client.query(page("conversation", ["missed"]));
    expect(requests.at(-1)).toEqual(["missed"]);
  } finally {
    client.clear();
  }
});

test("overlapping pages reuse the most recently refreshed message context", async () => {
  const client = new QueryClient();
  let title = "Original";
  const { requests, page } = fakeMessagePageServer((id) => pageRow(id, title));
  try {
    const first = page("conversation", ["a", "b"]);
    const second = page("conversation", ["a", "b", "c"]);
    await client.query(first);
    await client.query(second);
    title = "Renamed";
    const refreshed = await client.query({ ...first, staleTime: 0 });
    client.setQueryData(second.queryKey, client.getQueryData(second.queryKey), { updatedAt: 1 });
    client.setQueryData(first.queryKey, refreshed, { updatedAt: 2 });
    const after = await client.query(page("conversation", ["a", "b", "c", "d"]));
    expect(after[0]!.links[0]!.title).toBe("Renamed");
    expect(after[1]!.links[0]!.title).toBe("Renamed");
    expect(requests).toEqual([["a", "b"], ["c"], ["a", "b"], ["d"]]);
  } finally {
    client.clear();
  }
});

test("an invalidated context page is not reused", async () => {
  const client = new QueryClient();
  const { requests, page } = fakeMessagePageServer();
  try {
    await client.query(page("conversation", ["a", "b"]));
    await client.invalidateQueries({ queryKey: queryKeys.messagePages("org", "conversation") });
    const after = await client.query(page("conversation", ["a", "b", "c"]));
    expect(requests).toEqual([
      ["a", "b"],
      ["a", "b", "c"],
    ]);
    expect(after.map((row) => row.messageId)).toEqual(["a", "b", "c"]);
  } finally {
    client.clear();
  }
});

test("opening and refreshing a context window reads zero unrelated rows and reuses overlapping IDs on open", async () => {
  const client = new QueryClient();
  let title = "Original";
  const { page, requests } = fakeMessagePageServer((id) => pageRow(id, id === "a" ? title : id));
  const current = page("conversation", ["a", "b"]);
  try {
    await client.query(page("conversation", ["older", "a"]));
    let reads = 0;
    for (let i = 0; i < 50; i++) {
      const id = `old-${i}`;
      client.setQueryData(page("conversation", [id]).queryKey, [
        {
          ...pageRow(id),
          get messageId() {
            reads++;
            return id;
          },
        },
      ]);
    }
    const before = await client.query(current);
    expect(requests).toEqual([["older", "a"], ["b"]]);
    expect(before).toEqual([pageRow("a", title), pageRow("b")]);
    title = "Renamed";
    const after = await client.query({ ...current, staleTime: 0 });
    expect(requests.at(-1)).toEqual(["a", "b"]);
    expect(after[0]?.links[0]?.title).toBe(title);
    expect(after[1]).toBe(before[1]);
    expect(reads).toBe(0);
  } finally {
    client.clear();
  }
});

test("a context page longer than the server's request limit loads and refetches in batches", async () => {
  const client = new QueryClient();
  const requests: string[][] = [];
  const getPage: typeof getMessagePage = async ({ data }) => {
    requests.push(data.messageIds);
    if (data.messageIds.length > 50) throw new Error("At most 50 messages are allowed.");
    return data.messageIds.map((id) => pageRow(id));
  };
  const ids = Array.from({ length: 120 }, (_, index) => `m${index}`);
  const page = (messageIds: string[]) =>
    messagePageOptions("org", "conversation", messageIds, getPage);
  try {
    await client.query(page(ids.slice(0, 50)));
    await client.query(page(ids.slice(0, 51)));
    await client.invalidateQueries({ queryKey: queryKeys.messagePages("org", "conversation") });
    const refetched = await client.query({ ...page(ids.slice(0, 51)), staleTime: 0 });
    const loaded = await client.query(page(ids));
    expect(refetched.map((row) => row.messageId)).toEqual(ids.slice(0, 51));
    expect(loaded.map((row) => row.messageId)).toEqual(ids);
    expect(requests.filter((request) => request.length > 50)).toEqual([]);
  } finally {
    client.clear();
  }
});

test("no context request is sent when every ID is cached", async () => {
  const client = new QueryClient();
  const { requests, page } = fakeMessagePageServer();
  try {
    await client.query(page("conversation", ["a", "b", "c"]));
    const after = await client.query(page("conversation", ["c", "a"]));
    expect(requests).toEqual([["a", "b", "c"]]);
    expect(after.map((row) => row.messageId)).toEqual(["c", "a"]);
  } finally {
    client.clear();
  }
});

test("a new message's context page keeps the row objects of unchanged messages", async () => {
  const client = new QueryClient();
  const row = pageRow;
  let server = [row("one", "First"), row("two", "Second")];
  const getPage: typeof getMessagePage = async () => server;
  const page = (conversationId: string, messageIds: string[]) =>
    messagePageOptions("org", conversationId, messageIds, getPage);
  try {
    const before = await client.query(page("conversation", ["one", "two"]));
    server = [row("one", "First"), row("two", "Renamed"), row("three", "Third")];
    await client.invalidateQueries({ queryKey: queryKeys.messagePages("org", "conversation") });
    const after = await client.query(page("conversation", ["one", "two", "three"]));
    expect(after[0]).toBe(before[0]!);
    expect(after[1]).not.toBe(before[1]!);
    expect(after).toEqual(server);
    const other = await client.query(page("other", ["one"]));
    expect(other[0]).not.toBe(after[0]!);
  } finally {
    client.clear();
  }
});

test("a message page shows its linked records and their locations, in any organization", () => {
  const client = new QueryClient();
  const page = queryAt(client, queryKeys.messagePage("other", "conversation", ["message"]), [
    { links: [{ entityId: "task", location: "project" }] },
    { links: [{ entityId: "company", location: null }] },
  ]);
  expect(messagePageCache.owns(page.queryKey)).toBe(true);
  expect(messagePageCache.shows(page)).toEqual({ links: ["task", "project", "company"] });
  expect(messagePageCache.owns(queryKeys.related("org", "task"))).toBe(false);
  expect(messagePageCache.shows(queryAt(client, queryKeys.messagePage("org", "c", ["m"])))).toEqual(
    {},
  );
});

test("a related feed shows its excerpts by conversation and thread root; record groups are not feeds", () => {
  const client = new QueryClient();
  const feed = queryAt(client, queryKeys.related("org", "task"), [
    { conversationId: "conversation", messageId: "root", threadId: null },
    { conversationId: "conversation", messageId: "reply", threadId: "root" },
  ]);
  expect(relatedContextCache.shows(feed)).toEqual({
    threads: [
      { conversationId: "conversation", rootId: "root" },
      { conversationId: "conversation", rootId: "root" },
    ],
  });
  const groups = queryAt(client, [...queryKeys.related("org", "task"), "links"], {
    pages: [],
    pageParams: [],
  });
  expect(relatedContextCache.owns(groups.queryKey)).toBe(false);
  expect(relatedContextCache.shows(groups)).toEqual({});
  expect(relatedContextCache.read(queryAt(client, queryKeys.related("org", "loading")))).toBe(
    undefined,
  );
});

test("a message preview shows its root and message", () => {
  const client = new QueryClient();
  const preview = queryAt(client, [...queryKeys.messageTargets("org", "conversation"), "reply"], {
    root: { id: "root" },
    message: { id: "reply" },
  });
  expect(messageTargetCache.shows(preview)).toEqual({ messages: ["root", "reply"] });
  expect(messageTargetCache.owns(queryKeys.messages("org", "conversation"))).toBe(false);
});

test("record labels read their cached labels and nothing outside their prefix", () => {
  const client = new QueryClient();
  const labels = [{ id: "row", location: "table" }];
  const query = queryAt(client, queryKeys.recordLabels("org", ["row"]), labels);
  expect(recordLabelsCache.read(query)?.map((label) => [label.id, label.location])).toEqual([
    ["row", "table"],
  ]);
  expect(recordLabelsCache.read(queryAt(client, queryKeys.related("org", "row"), []))).toBe(
    undefined,
  );
});
