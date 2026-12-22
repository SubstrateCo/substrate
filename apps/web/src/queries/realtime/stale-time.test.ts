import { QueryClient, type QueryKey } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { createRealtimeHealth } from "./health";
import { createRealtimeStaleTime, realtimeGcTime } from "./stale-time";
import { afterEach, describe, expect, setSystemTime, test } from "bun:test";

afterEach(() => {
  setSystemTime();
});

/** Reads `queryKey` once, then counts the reads of a route revisit one minute later. */
async function revisitReads(queryKey: QueryKey, live: boolean, invalidate = false) {
  const health = createRealtimeHealth();
  const connection = health.open("org");
  if (live) connection.update({ socket: "connected", health: "fresh" });
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: createRealtimeStaleTime(health), retry: false } },
  });
  let reads = 0;
  const read = async () => ++reads;
  const options = { queryKey, queryFn: read };
  setSystemTime(new Date("2026-12-05T10:00:00.000Z"));
  await client.query(options);
  if (invalidate) await client.invalidateQueries({ queryKey, refetchType: "none" });
  setSystemTime(new Date("2026-12-05T10:01:00.000Z"));
  await client.query(options);
  client.clear();
  return reads - 1;
}

const covered = [
  queryKeys.conversationList("org"),
  queryKeys.conversationList("org", "conversation"),
  queryKeys.sidebarSections("org"),
  queryKeys.conversationMembers("org", "conversation"),
  queryKeys.messageUnread("org"),
  queryKeys.messages("org", "conversation"),
  queryKeys.discussionPreview("org", "conversation"),
  queryKeys.conversationLinks("org", "conversation"),
  queryKeys.threadFollowing("org", "conversation", "thread"),
  queryKeys.conversationReactions("org", "conversation"),
  queryKeys.contactInteractions("org"),
  queryKeys.featureFlags("org", "user"),
  queryKeys.projects("org"),
  queryKeys.project("org", "project"),
  queryKeys.recordAttachments("org", "record"),
  queryKeys.taskSourceAttachments("org", "project", "task"),
  queryKeys.notificationEvents("org"),
  queryKeys.related("org", "record"),
  queryKeys.activity("org", "record"),
  queryKeys.recordDiscussion("org", "record"),
  [...queryKeys.searchPages("org"), { query: "release", kind: "all" }],
  queryKeys.organizationSummary("org"),
  queryKeys.organizationApps("org", "user"),
  [...queryKeys.interfaces("org"), "list"],
  [...queryKeys.interfaces("org"), "interface", "interface"],
  [...queryKeys.interfaces("org"), "people", "interface"],
  [...queryKeys.tables("org"), "list"],
  [...queryKeys.tables("org"), "table", "table"],
  [...queryKeys.tables("org"), "people", "table"],
  [...queryKeys.tables("org"), "rows", { tableId: "table" }],
  [...queryKeys.tables("org"), "row", "row"],
  [...queryKeys.crm("org"), "deals", "list"],
  queryKeys.crmRecord("org", "deals", "deal"),
  queryKeys.crmPipeline("org"),
  [...queryKeys.crm("org"), "settings"],
  [...queryKeys.crm("org"), "follow-ups", "deal"],
  [...queryKeys.contactRecords("org"), "follow-ups", "company"],
  [...queryKeys.contacts("org"), "list"],
  [...queryKeys.contacts("org"), "record", "contact"],
  [...queryKeys.contacts("org"), "company", "company"],
  [...queryKeys.fileLibrary("org"), "list"],
  [...queryKeys.fileLibrary("org"), "record", "file"],
];

const uncovered = [
  queryKeys.agentWorkStatus("user", "org"),
  queryKeys.attention("user"),
  queryKeys.linkMetadata("org", "https://example.com"),
  queryKeys.calendarEvents("org"),
  queryKeys.meeting("org", "conversation"),
  // Interaction writes hint their contacts, not the deals and companies that list them.
  [...queryKeys.crm("org"), "timeline", "deal"],
  [...queryKeys.contactRecords("org"), "timeline", "company"],
  queryKeys.recordLabels("org", ["record"]),
  queryKeys.search("org"),
  queryKeys.managedConversations("org"),
  queryKeys.messageUnread("other"),
  queryKeys.session,
];

describe("realtime stale time", () => {
  test("a revisit reads no hint-covered query again while realtime is live", async () => {
    const reads = await Promise.all(covered.map((key) => revisitReads(key, true)));
    expect(reads).toEqual(covered.map(() => 0));
  });

  test("a revisit reads hint-covered queries again once realtime is not live", async () => {
    const reads = await Promise.all(covered.map((key) => revisitReads(key, false)));
    expect(reads).toEqual(covered.map(() => 1));
  });

  test("queries without hints in this workspace still age after 30 seconds while live", async () => {
    const reads = await Promise.all(uncovered.map((key) => revisitReads(key, true)));
    expect(reads).toEqual(uncovered.map(() => 1));
  });

  test("a hint's invalidation still makes a covered query read again while live", async () => {
    expect(await revisitReads(queryKeys.messageUnread("org"), true, true)).toBe(1);
    expect(await revisitReads(queryKeys.discussionPreview("org", "conversation"), true, true)).toBe(
      1,
    );
  });

  test("discussion previews retain the normal short message-history lifetime", () => {
    expect(realtimeGcTime(queryKeys.discussionPreview("org", "conversation"))).toBeUndefined();
    expect(realtimeGcTime(queryKeys.messages("org", "conversation"))).toBeUndefined();
    expect(realtimeGcTime(queryKeys.searchPages("org"))).toBeUndefined();
  });
});
