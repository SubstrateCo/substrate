import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { QueryClient, QueryObserver } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { realtimeHealth } from "../realtime/health";
import { testRealtimeCache } from "../realtime/test-support";
import { addCreatedSection, settleSidebarWrite } from "./sidebar";
import { afterEach, beforeEach, expect, test, vi } from "bun:test";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

test("a delayed creation keeps the section already refreshed by realtime", () => {
  const created = { id: "one", name: "Created", sortKey: "a" };
  const renamed = { ...created, name: "Renamed" };
  expect(addCreatedSection([], created)).toEqual([created]);
  expect(addCreatedSection([renamed], created)).toEqual([renamed]);
});

/** The person's conversation list and sections, with their read counts. */
function sidebar(client: QueryClient) {
  const reads = { list: 0, sections: 0 };
  const readList = async () => {
    reads.list++;
    return [];
  };
  const readSections = async () => {
    reads.sections++;
    return [];
  };
  const stops = [
    new QueryObserver(client, {
      queryKey: queryKeys.conversationList("org"),
      initialData: [],
      staleTime: Infinity,
      queryFn: () => readList(),
    }).subscribe(() => {}),
    new QueryObserver(client, {
      queryKey: queryKeys.sidebarSections("org"),
      initialData: [],
      staleTime: Infinity,
      queryFn: () => readSections(),
    }).subscribe(() => {}),
  ];
  return { reads, stop: () => stops.forEach((stop) => stop()) };
}

const echo = {
  version: 1,
  type: "change",
  organizationId: "org",
  domain: "messaging",
  scope: "sidebar",
} as const;

for (const live of [true, false]) {
  test(`a sidebar write ${live ? "while realtime is live reads the list once, through its hint" : "without live realtime reads the list itself"}`, async () => {
    const client = new QueryClient();
    const view = sidebar(client);
    const connection = realtimeHealth.open("org");
    if (live) connection.update({ socket: "connected", health: "fresh" });
    const cache = testRealtimeCache(client);
    try {
      await settleSidebarWrite(client, "org")(null);
      if (live) {
        await cache.receive({ ...echo, id: crypto.randomUUID() });
        await advanceTimersAsync(100);
      }
      expect(view.reads).toEqual({ list: 1, sections: 1 });
    } finally {
      cache.dispose();
      connection.close();
      view.stop();
      client.clear();
    }
  });
}

test("a failed sidebar write reads the list back while realtime is live", async () => {
  const client = new QueryClient();
  const view = sidebar(client);
  const connection = realtimeHealth.open("org");
  connection.update({ socket: "connected", health: "fresh" });
  try {
    await settleSidebarWrite(client, "org")(new Error("Rejected"));
    expect(view.reads).toEqual({ list: 1, sections: 1 });
  } finally {
    connection.close();
    view.stop();
    client.clear();
  }
});
