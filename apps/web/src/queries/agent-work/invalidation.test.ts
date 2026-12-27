import { ApiError } from "@substrate/contracts/http-result";

import { MutationObserver, QueryClient, QueryObserver, type QueryKey } from "@tanstack/react-query";

import { runBulkMutation } from "../invalidation";
import { queryKeys } from "../keys";
import { queryTargetFilter, type QueryTarget } from "../targets";
import { countRead } from "../test-support";
import { bridgeChangeTargets } from "./bridge/sync";
import { agentWorkInvalidations } from "./invalidation";
import { requestActionMutationOptions, workMutationOptions } from "./mutations";
import { describe, expect, test } from "bun:test";

type Requests = NonNullable<Parameters<typeof requestActionMutationOptions>[3]>;

const requests = (settle: () => Promise<void>): Requests => ({
  respondToRequest: settle,
  approveProposal: settle,
  declineProposal: settle,
});

const target = crypto.randomUUID();

function matched(cached: QueryKey[], targets: (QueryKey | QueryTarget)[]) {
  const client = new QueryClient();
  for (const key of cached) client.setQueryData(key, []);
  const hits = new Set(
    targets.flatMap((target) =>
      client
        .getQueryCache()
        .findAll(queryTargetFilter("queryKey" in target ? target : { queryKey: target }))
        .map((query) => JSON.stringify(query.queryKey)),
    ),
  );
  client.clear();
  return cached.filter((key) => hits.has(JSON.stringify(key)));
}

const cached = [
  queryKeys.agentWorkTurn("user", "org", "t1"),
  queryKeys.agentWorkConversation("user", "org", "c1"),
  queryKeys.agentWorkNeedsYou("user", "org"),
  queryKeys.messages("org", target),
  queryKeys.messages("org", "unrelated"),
  queryKeys.conversations("org"),
  queryKeys.project("org", "project"),
  queryKeys.agentWorkNeedsYou("user", "other-org"),
  queryKeys.agentWorkNeedsYou("other-user", "org"),
];

describe("agent-work mutation invalidation", () => {
  test("resolving a decision refreshes Focus and its count without refreshing other accounts", async () => {
    const client = new QueryClient();
    const refreshed = [queryKeys.attention("user"), queryKeys.attentionFocus("user", "org")];
    const untouched = [
      queryKeys.attention("other-user"),
      queryKeys.attentionFocus("other-user", "org"),
      queryKeys.attentionFocus("user", "other-org"),
    ];
    for (const key of [...refreshed, ...untouched]) client.setQueryData(key, []);
    try {
      await new MutationObserver(
        client,
        requestActionMutationOptions(
          client,
          "user",
          "org",
          requests(async () => {}),
        ),
      ).mutate({ kind: "decline", requestId: "request" });
      for (const key of refreshed) expect(client.getQueryState(key)?.isInvalidated).toBe(true);
      for (const key of untouched) expect(client.getQueryState(key)?.isInvalidated).toBe(false);
    } finally {
      client.clear();
    }
  });

  test("an approved task reads overlapping context targets once without canceling them", async () => {
    const client = new QueryClient();
    const keys = [
      queryKeys.activity("org", "task"),
      queryKeys.related("org", "task"),
      queryKeys.messagePage("org", "conversation", ["message"]),
    ];
    const reads = keys.map(() => 0);
    let canceled = 0;
    const response = Promise.withResolvers<{ links: unknown[] }[]>();
    const stops = keys.map((queryKey, index) =>
      new QueryObserver(client, {
        queryKey,
        initialData: [{ links: ["task"] }],
        staleTime: Infinity,
        queryFn: ({ signal }) => {
          countRead(reads, index);
          signal.addEventListener("abort", () => canceled++);
          return response.promise;
        },
      }).subscribe(() => {}),
    );
    try {
      const pending = new MutationObserver(
        client,
        requestActionMutationOptions(
          client,
          "user",
          "org",
          requests(async () => {}),
        ),
      ).mutate({
        kind: "approve",
        requestId: "request",
        action: {
          tool: "create_tasks",
          input: { records: [{ projectId: target, title: "Follow up" }] },
        },
      });
      response.resolve([{ links: [] }]);
      await pending;
      expect(reads).toEqual([1, 1, 1]);
      expect(canceled).toBe(0);
      for (const key of keys) expect(client.getQueryData(key)).toEqual([{ links: [] }]);
    } finally {
      response.resolve([]);
      stops.forEach((stop) => stop());
      client.clear();
    }
  });

  test("a conflict still refreshes the owner's requests, but not another owner's", async () => {
    const client = new QueryClient();
    const key = queryKeys.agentWorkConversation("user", "org", "conversation");
    const otherOwner = queryKeys.agentWorkConversation("other-user", "org", "conversation");
    for (const cachedKey of [key, otherOwner]) client.setQueryData(cachedKey, []);
    try {
      const action = new MutationObserver(
        client,
        requestActionMutationOptions(
          client,
          "user",
          "org",
          requests(async () => {
            throw new ApiError("CONFLICT", "Already answered.", 409);
          }),
        ),
      );
      const result = await action
        .mutate({ kind: "decline", requestId: "request" })
        .catch((error: Error) => error);
      expect(result).toMatchObject({ status: 409 });
      expect(client.getQueryState(key)?.isInvalidated).toBe(true);
      expect(client.getQueryState(otherOwner)?.isInvalidated).toBe(false);
    } finally {
      client.clear();
    }
  });

  test("a failed bulk command refreshes after the last successful sibling commits", async () => {
    const client = new QueryClient();
    const key = queryKeys.attention("user");
    client.setQueryData(key, 0);
    const slow = Promise.withResolvers<void>();
    const failed = new Error("conflict");
    const action = new MutationObserver(
      client,
      workMutationOptions(client, "user", "org", () =>
        runBulkMutation([
          Promise.reject(failed),
          slow.promise.then(() => {
            client.setQueryData(key, 1);
          }),
        ]),
      ),
    );
    try {
      const result = action.mutate(undefined).catch((error: Error) => error);
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(client.getQueryState(key)?.isInvalidated).toBe(false);
      slow.resolve();
      expect(await result).toBe(failed);
      expect(client.getQueryData(key)).toBe(1);
      expect(client.getQueryState(key)?.isInvalidated).toBe(true);
    } finally {
      slow.resolve();
      client.clear();
    }
  });

  test("a failed work command still refreshes the owner's server work in this workspace", async () => {
    const client = new QueryClient();
    const server = [
      queryKeys.agentWorkRoutines("user", "org", "agent"),
      queryKeys.agentWorkActivity("user", "org", "agent"),
      queryKeys.attention("user"),
      queryKeys.attentionFocus("user", "org"),
    ];
    const untouched = [
      queryKeys.agentWorkTurnEvents("user", "org", "turn"),
      queryKeys.agentWorkRoutines("user", "other-org", "agent"),
    ];
    for (const key of [...server, ...untouched]) client.setQueryData(key, []);
    try {
      const conflict = new ApiError("CONFLICT", "The routine changed.", 409);
      const action = new MutationObserver(
        client,
        workMutationOptions(client, "user", "org", async (_id: string) => {
          throw conflict;
        }),
      );
      expect(await action.mutate("routine").catch((error: Error) => error)).toBe(conflict);
      for (const key of server) expect(client.getQueryState(key)?.isInvalidated).toBe(true);
      for (const key of untouched) expect(client.getQueryState(key)?.isInvalidated).toBe(false);
    } finally {
      client.clear();
    }
  });

  test("an answer or command refreshes only this owner's server work, not local data or other workspaces", () => {
    const local = [
      queryKeys.agentWorkTurnEvents("user", "org", "t1"),
      queryKeys.agentWorkTurnRuns("user", "org", "t1"),
      queryKeys.agentWorkHomed("user", "org"),
      queryKeys.agentWorkMemory("user", "org", "agent"),
      queryKeys.agentWorkUsage("user", "org", 30),
    ];
    const status = queryKeys.agentWorkStatus("user", "org");
    const keys = agentWorkInvalidations("user", "org", { kind: "agent-work" });
    expect(matched([...cached, status, ...local], keys)).toEqual([...cached.slice(0, 3), status]);
  });

  test("an approval refreshes its domain, reactions, notifications and searches without crossing owner or workspace boundaries", () => {
    const shown = [
      queryKeys.messageReactions("org", target, "m1"),
      queryKeys.notifications("org"),
      [...queryKeys.search("org"), { query: "follow" }],
      [...queryKeys.searchPages("org"), { query: "follow" }],
    ];
    const reply = agentWorkInvalidations("user", "org", {
      kind: "approved",
      action: { tool: "reply", input: { body: "Hi", to: { conversationId: target } } },
    });
    const task = agentWorkInvalidations("user", "org", {
      kind: "approved",
      action: {
        tool: "create_tasks",
        input: { records: [{ projectId: target, title: "Follow up" }] },
      },
    });
    const unknown = agentWorkInvalidations("user", "org", { kind: "approved", action: null });
    expect(matched([...cached, ...shown], reply)).toEqual([
      ...cached.slice(0, 4),
      queryKeys.conversations("org"),
      shown[0]!,
      shown[2]!,
      shown[3]!,
    ]);
    expect(matched([...cached, ...shown], task)).toEqual([
      ...cached.slice(0, 3),
      queryKeys.project("org", "project"),
      ...shown.slice(1),
    ]);
    expect(matched(shown, unknown)).toEqual(shown);
  });
});

describe("bridge change hints", () => {
  const server = [
    queryKeys.agentWorkStatus("user", "org"),
    queryKeys.agentWorkTurn("user", "org", "t1"),
    queryKeys.agentWorkConversation("user", "org", "c1"),
    queryKeys.agentWorkActivity("user", "org", "a1"),
  ];

  test("a turn hint refreshes that turn and agent's local data, not other turns or agents", () => {
    const local = [
      queryKeys.agentWorkTurnEvents("user", "org", "t1"),
      queryKeys.agentWorkTurnRuns("user", "org", "t1"),
      queryKeys.agentWorkHomed("user", "org"),
      queryKeys.agentWorkMemory("user", "org", "a1"),
      queryKeys.agentWorkMemory("user", "org", "a2"),
      queryKeys.agentWorkTurnEvents("user", "org", "t2"),
      queryKeys.agentWorkTurnEvents("user", "other-org", "t1"),
      queryKeys.agentWorkUsage("user", "org", 30),
      ...server,
    ];
    const change = { userAgentId: "a1", turnId: "t1" };
    expect(matched(local, bridgeChangeTargets("user", "org", change))).toEqual(local.slice(0, 4));
  });

  test("streaming transcript hints do not refresh usage aggregates", () => {
    const usage = [
      queryKeys.agentWorkUsage("user", "org", 1),
      queryKeys.agentWorkUsage("user", "org", 7),
      queryKeys.agentWorkUsage("user", "org", 30),
      queryKeys.agentWorkUsage("user", "org", 90),
    ];
    expect(matched(usage, bridgeChangeTargets("user", "org", { turnId: "t1" }))).toEqual([]);
    expect(
      matched(usage, bridgeChangeTargets("user", "org", { userAgentId: "a1", turnId: "t1" })),
    ).toEqual([]);
  });

  test("a hint without IDs refreshes every local read of this workspace", () => {
    const local = [
      queryKeys.agentWorkTurnEvents("user", "org", "t1"),
      queryKeys.agentWorkHomed("user", "org"),
      queryKeys.agentWorkHomed("user", "other-org"),
      ...server,
    ];
    expect(matched(local, bridgeChangeTargets("user", "org", {}))).toEqual(local.slice(0, 2));
  });
});
