import type { MeetingSnapshot } from "@substrate/contracts/meetings";

import { MutationObserver, QueryClient, QueryObserver } from "@tanstack/react-query";

import { meetingMutationOptions } from "./mutations";
import { meetingQueryOptions } from "./options";
import { queryKeys } from "@/queries/keys";
import { expect, mock, test } from "bun:test";

for (const action of ["leave", "end", "remove"] as const) {
  test(`${action} uses its returned snapshot without a second GET and still refreshes rings`, async () => {
    const client = new QueryClient();
    const key = queryKeys.meeting("org", "conversation");
    const before: MeetingSnapshot = {
      availability: "available",
      conversationId: "conversation",
      call: {
        id: "call",
        hostActorId: "host",
        startedAt: "2026-12-02T00:00:00.000Z",
        participants: [],
        tracks: [],
      },
    };
    const after: MeetingSnapshot = { ...before, call: null };
    const ringsKey = queryKeys.meetingRingList("org", "conversation", "call");
    client.setQueryData(key, before);
    client.setQueryData(ringsKey, { rings: ["pending"] });
    let snapshotGets = 0;
    const readRings = mock(async () => ({ rings: [] }));
    const snapshot = new QueryObserver(client, {
      ...meetingQueryOptions("org", "conversation"),
      staleTime: Infinity,
      queryFn: async () => {
        snapshotGets++;
        return after;
      },
    });
    const rings = new QueryObserver(client, {
      queryKey: ringsKey,
      staleTime: Infinity,
      queryFn: readRings,
    });
    const unsubscribeSnapshot = snapshot.subscribe(() => {});
    const unsubscribeRings = rings.subscribe(() => {});
    try {
      const options = meetingMutationOptions(client, "org", "conversation");
      if (action === "end") {
        await new MutationObserver(client, {
          ...options.end,
          mutationFn: async (_callId: string) => after,
        }).mutate("call");
      } else {
        await new MutationObserver(client, {
          ...options[action],
          mutationFn: async (_target: { callId: string; participantId: string }) => after,
        }).mutate({ callId: "call", participantId: "joined" });
      }
      expect(snapshot.getCurrentResult().data).toEqual(after);
      expect(snapshotGets).toBe(0);
      expect(readRings).toHaveBeenCalledTimes(1);
      expect(rings.getCurrentResult().data).toEqual({ rings: [] });

      // A later remote change must still be read, even just after the local response.
      await client.invalidateQueries({ queryKey: key });
      expect(snapshotGets).toBe(1);
    } finally {
      unsubscribeSnapshot();
      unsubscribeRings();
      client.clear();
    }
  });
}

test("a snapshot GET started before ending cannot restore the old call after the response", async () => {
  const client = new QueryClient();
  const options = meetingQueryOptions("org", "conversation");
  const before: MeetingSnapshot = {
    availability: "available",
    conversationId: "conversation",
    call: {
      id: "call",
      hostActorId: "host",
      startedAt: "2026-12-02T00:00:00.000Z",
      participants: [],
      tracks: [],
    },
  };
  const after: MeetingSnapshot = { ...before, call: null };
  client.setQueryData(options.queryKey, before);
  const pending = Promise.withResolvers<MeetingSnapshot>();
  let reads = 0;
  const snapshot = new QueryObserver(client, {
    ...options,
    staleTime: Infinity,
    queryFn: () => {
      reads++;
      return reads === 1 ? pending.promise : Promise.resolve(after);
    },
  });
  const unsubscribe = snapshot.subscribe(() => {});
  try {
    const oldRead = snapshot.refetch();
    await new MutationObserver(client, {
      ...meetingMutationOptions(client, "org", "conversation").end,
      mutationFn: async (_callId: string) => after,
    }).mutate("call");
    pending.resolve(before);
    await oldRead;
    expect(snapshot.getCurrentResult().data).toEqual(after);
    expect(reads).toBe(2);
  } finally {
    pending.resolve(before);
    unsubscribe();
    client.clear();
  }
});

for (const refresh of ["GET", "structurally shared write"] as const) {
  test(`a ${refresh} completed during an action cannot be overwritten by its delayed snapshot`, async () => {
    const client = new QueryClient();
    const options = meetingQueryOptions("org", "conversation");
    const current: MeetingSnapshot = {
      availability: "available",
      conversationId: "conversation",
      call: {
        id: "new-call",
        hostActorId: "host",
        startedAt: "2026-12-02T00:00:00.000Z",
        participants: [],
        tracks: [],
      },
    };
    client.setQueryData(options.queryKey, current);
    const updatedAt = client.getQueryState(options.queryKey)!.dataUpdatedAt;
    const response = Promise.withResolvers<MeetingSnapshot>();
    const dispatched = Promise.withResolvers<void>();
    let reads = 0;
    const snapshot = new QueryObserver(client, {
      ...options,
      staleTime: Infinity,
      queryFn: async () => {
        reads++;
        return current;
      },
    });
    const unsubscribe = snapshot.subscribe(() => {});
    try {
      const action = new MutationObserver(client, {
        ...meetingMutationOptions(client, "org", "conversation").end,
        mutationFn: async (_callId: string) => {
          dispatched.resolve();
          return response.promise;
        },
      }).mutate("old-call");
      await dispatched.promise;
      if (refresh === "GET") {
        await snapshot.refetch();
      } else {
        client.setQueryData(options.queryKey, structuredClone(current), { updatedAt });
        expect(client.getQueryData(options.queryKey)).toBe(current);
        expect(client.getQueryState(options.queryKey)!.dataUpdatedAt).toBe(updatedAt);
      }
      response.resolve({ ...current, call: null });
      await action;
      expect(snapshot.getCurrentResult().data).toEqual(current);
      expect(reads).toBe(refresh === "GET" ? 2 : 1);
    } finally {
      response.resolve(current);
      unsubscribe();
      client.clear();
    }
  });
}
