import type { AgentNeedsYou } from "@substrate/contracts/agent-work";

import { dockEntries } from "./dock-entries";
import { request } from "@/lib/agent-work/test-support";
import { expect, test } from "bun:test";

test("the dock lists the server's questions, routine revisions and held replies without duplicate requests", () => {
  const data: AgentNeedsYou = {
    requests: [request()],
    turns: [],
    items: [],
    refreshInMs: null,
    routines: [
      {
        updatedAt: "2026-11-01T10:00:00Z",
        agent: { actorId: "actor", name: "Atlas" },
        routine: {
          id: "routine",
          userAgentId: "agent",
          name: "Digest",
          prompt: "Summarize.",
          cron: "0 9 * * *",
          timezone: "UTC",
          revision: 2,
          approvedRevision: 1,
          destination: { conversationId: "conversation", threadId: null },
          catchUp: "latest",
          enabled: true,
          allowReport: false,
          expiresAt: null,
          maxRuns: null,
          runsStarted: 0,
          nextFireAt: null,
          lastFiredAt: null,
          createdAt: "2026-11-01T10:00:00Z",
        },
      },
    ],
    limits: [
      {
        id: "item",
        userAgentId: "agent",
        agent: { actorId: "actor", name: "Atlas" },
        warning: { name: "Atlas", owner: { itemId: "item", reason: "starts", limit: 1 } },
        place: null,
        createdAt: "2026-11-02T10:00:00Z",
      },
    ],
  };
  expect(dockEntries(data).map((entry) => entry.id)).toEqual([
    "routine:routine",
    "limit:item",
    "request:request",
  ]);
  expect(dockEntries({ ...data, routines: [], limits: [], requests: [] })).toEqual([]);
});
