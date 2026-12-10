import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { QueryClient, QueryObserver } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { conversationsQueryOptions } from "../messaging/options";
import { testRealtimeCache } from "./test-support";
import type { listConversations } from "@/api/messaging/requests";
import type { Conversation } from "@/lib/messaging/conversations";
import { afterEach, beforeEach, expect, vi, test } from "bun:test";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const conversation = (id: string, createdAt: string, memberCount = 2): Conversation => ({
  id,
  organizationId: "org",
  kind: "channel",
  subjectEntityId: null,
  name: id,
  private: false,
  createdBy: "user",
  createdAt,
  subject: null,
  canPost: true,
  archived: false,
  canArchive: false,
  organizations: [],
  partner: false,
  members: [],
  memberCount,
  joined: true,
  sidebarSectionId: null,
  sidebarSortKey: null,
  sidebarHidden: false,
  canShare: true,
  canManage: true,
  canDelete: true,
});

function fixture(stored: Conversation[], { fail = false } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let fullReads = 0;
  let sectionReads = 0;
  const oneReads: (string | undefined)[] = [];
  const readList = async () => {
    fullReads++;
    return [...stored];
  };
  const readSections = async () => {
    sectionReads++;
    return [];
  };
  const list = new QueryObserver(client, {
    ...conversationsQueryOptions("org"),
    staleTime: Infinity,
    queryFn: () => readList(),
  });
  const stops = [
    list.subscribe(() => {}),
    new QueryObserver(client, {
      queryKey: queryKeys.sidebarSections("org"),
      initialData: [],
      staleTime: Infinity,
      queryFn: () => readSections(),
    }).subscribe(() => {}),
  ];
  // SAFETY: the patch reads only the rows a selected read returns for its conversation.
  const loadConversations = (async ({ data }: Parameters<typeof listConversations>[0]) => {
    oneReads.push(data.conversationId);
    if (fail) throw new Error("Unavailable");
    return stored.filter((item) => item.id === data.conversationId);
  }) as typeof listConversations;
  const cache = testRealtimeCache(client, { batchMs: 5, loadConversations });
  return {
    list,
    oneReads,
    reads: () => ({ full: fullReads, sections: sectionReads }),
    hint: (conversationId: string) =>
      cache.receive({
        version: 1,
        type: "change",
        id: crypto.randomUUID(),
        organizationId: "org",
        domain: "messaging",
        scope: "members",
        conversationId,
      }),
    async loaded() {
      await list.refetch();
      fullReads = 0;
    },
    close() {
      cache.dispose();
      stops.forEach((stop) => stop());
      client.clear();
    },
  };
}

const ids = (rows: Conversation[] | undefined) => rows?.map((row) => row.id);

test("a membership hint cannot put an archived channel back in the active list", async () => {
  const stored = [conversation("a", "2026-01-01")];
  const f = fixture(stored);
  try {
    await f.loaded();
    stored[0] = { ...stored[0]!, archived: true, canPost: false };
    await f.hint("a");
    await advanceTimersAsync(10);
    expect(ids(f.list.getCurrentResult().data)).toEqual([]);
    stored[0] = { ...stored[0]!, archived: false, canPost: true };
    await f.hint("a");
    await advanceTimersAsync(10);
    expect(ids(f.list.getCurrentResult().data)).toEqual(["a"]);
  } finally {
    f.close();
  }
});

test("a membership change reads only its conversation into the Messages list", async () => {
  const stored = [conversation("a", "2026-01-01"), conversation("c", "2026-01-03")];
  const f = fixture(stored);
  try {
    await f.loaded();
    // Someone joins b, which the reader now sees; c gains a member; a is no longer visible.
    stored.splice(1, 0, conversation("b", "2026-01-02"));
    stored[2] = conversation("c", "2026-01-03", 3);
    stored.splice(0, 1);
    await f.hint("b");
    await f.hint("c");
    await f.hint("a");
    await advanceTimersAsync(10);
    expect(f.oneReads).toEqual(["b", "c", "a"]);
    expect(f.reads()).toEqual({ full: 0, sections: 0 });
    expect(ids(f.list.getCurrentResult().data)).toEqual(["b", "c"]);
    expect(f.list.getCurrentResult().data?.[1]?.memberCount).toBe(3);
  } finally {
    f.close();
  }
});

test("a failed membership read reads the whole list instead", async () => {
  const stored = [conversation("a", "2026-01-01")];
  const f = fixture(stored, { fail: true });
  try {
    await f.loaded();
    await f.hint("a");
    await advanceTimersAsync(10);
    expect(f.oneReads).toEqual(["a"]);
    expect(f.reads()).toEqual({ full: 1, sections: 0 });
  } finally {
    f.close();
  }
});
