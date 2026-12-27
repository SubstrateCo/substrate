import { open } from "./adapter-test-support.ts";
import { expect, test } from "bun:test";

const plan = {
  sessionUpdate: "plan_update" as const,
  plan: {
    type: "items" as const,
    planId: "review",
    entries: [
      { content: "Review changes", status: "in_progress" as const, priority: "high" as const },
    ],
  },
};
const removed = { sessionUpdate: "plan_removed" as const, planId: "review" };

test.each([1, 2])(
  "v%i keeps child tools and plans distinct without exposing child answers and inputs",
  async (version) => {
    const child = {
      sessionUpdate: "subagent_update" as const,
      sessionId: "child",
      title: "Research",
      state: { state: "running" as const },
    };
    const tool = {
      toolCallId: "call",
      title: "private title",
      kind: "read" as const,
      rawInput: { path: "private file" },
      content: [
        { type: "content" as const, content: { type: "text" as const, text: "private output" } },
      ],
      status: "completed" as const,
    };
    const message = {
      sessionUpdate: "agent_message_chunk" as const,
      messageId: "msg",
      content: { type: "text" as const, text: "private notes" },
    };
    const f = await open({
      protocolVersions: [version],
      defaultTurn: [
        version === 1 ? { v1Update: plan } : { v2Update: plan },
        { tool: { id: "call", title: "Parent tool" } },
        version === 1 ? { v1Update: child } : { v2Update: child },
        { sessionId: "child", ...(version === 1 ? { v1Update: plan } : { v2Update: plan }) },
        { sessionId: "child", ...(version === 1 ? { v1Update: message } : { v2Update: message }) },
        version === 1
          ? { sessionId: "child", v1Update: { sessionUpdate: "tool_call", ...tool } }
          : { sessionId: "child", v2Update: { sessionUpdate: "tool_call_update", ...tool } },
        { sessionId: "child", ...(version === 1 ? { v1Update: removed } : { v2Update: removed }) },
        { child: { sessionId: "child", running: false } },
        { toolDone: { id: "call", status: "completed" } },
        version === 1 ? { v1Update: removed } : { v2Update: removed },
        { text: "Final answer" },
      ],
    });
    try {
      await f.adapter.turn({ inputIds: ["a"], text: "go" }, { mode: "interactive" });
      if (version === 1)
        expect(f.calls("initialize")[0]).toMatchObject({ clientCapabilities: { plan: {} } });
      const events = f.events.map(({ body }) => body);
      const plans = events.flatMap((body) => (body.type === "plan.updated" ? [body.plan] : []));
      expect(plans).toHaveLength(4);
      expect(plans[0]).toMatchObject({
        id: "review",
        steps: [{ text: "Review changes", status: "in_progress" }],
      });
      expect(plans[1]!.id).not.toBe("review");
      expect(plans[1]!.summary).toContain("Research");
      expect(plans.slice(2)).toEqual([
        { id: plans[1]!.id, steps: [] },
        { id: "review", steps: [] },
      ]);
      const calls = events.filter((body) => body.type === "item.completed");
      expect(calls.some((call) => call.itemId === "call")).toBe(true);
      expect(calls).toContainEqual(
        expect.objectContaining({
          itemId: 'acp:child:["child","tool","call"]',
          status: "completed",
        }),
      );
      expect(events.filter((body) => body.type === "text")).toEqual([
        { type: "text", text: "Final answer" },
      ]);
      expect(JSON.stringify(events)).not.toContain("private");
    } finally {
      await f.adapter.disconnect();
    }
  },
);
