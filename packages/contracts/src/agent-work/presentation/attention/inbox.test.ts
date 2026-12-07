import { attentionTurn, hiddenRequest, request, status, uncertainItem } from "../test-support";
import { attentionAgentFilter, attentionEntries } from "./inbox";
import { expect, test } from "bun:test";

test("inbox rows show the actual question or approval instead of a generic card heading", () => {
  const entries = attentionEntries(
    {
      requests: [
        request({
          id: "question",
          payload: {
            type: "questions",
            title: "The agent has a question",
            questions: [
              {
                id: "answer",
                question: "Who gets the update?",
                header: "",
                options: [],
                multiSelect: false,
                allowCustom: true,
              },
            ],
          },
        }),
        request({
          id: "approval",
          kind: "permission",
          payload: {
            type: "approval",
            title: "Allow reading launch notes?",
            detail: null,
            options: [{ id: "once", label: "Allow once", style: "approve" }],
          },
        }),
      ],
      turns: [],
      items: [],
      refreshInMs: null,
    },
    [],
  );
  expect(entries.map(({ subject, group }) => ({ subject, group }))).toEqual([
    { subject: "Allow reading launch notes?", group: "Approvals" },
    { subject: "Who gets the update?", group: "Questions" },
  ]);
});

test("recovery lists uncertain input once and keeps older decisions first", () => {
  const entries = attentionEntries(
    {
      requests: [request({ createdAt: "2026-11-09T10:00:00Z" })],
      turns: [attentionTurn()],
      items: [uncertainItem()],
      refreshInMs: null,
    },
    [status({ state: "needs_you" })],
  );
  expect(entries.map((entry) => entry.id)).toEqual(["turn:turn", "request:request"]);
  const recovery = entries[0];
  expect(recovery).toMatchObject({ kind: "turn", uncertainItemIds: ["item"], group: "Recovery" });
});

test("hidden requests never use private titles or source names", () => {
  const entries = attentionEntries(
    {
      requests: [hiddenRequest()],
      turns: [],
      items: [],
      refreshInMs: null,
    },
    [],
  );
  expect(entries[0]?.subject).toBe("A conversation you can’t open");
});

test("the agent filter lists waiting agents by name and keeps only the chosen agent's entries", () => {
  const entries = attentionEntries(
    {
      requests: [
        request({ id: "r1", userAgentId: "zed", agent: { actorId: "zed", name: "Zed" } }),
        request({ id: "r2", userAgentId: "amy", agent: { actorId: "amy", name: "Amy" } }),
        request({ id: "r3", userAgentId: "zed", agent: { actorId: "zed", name: "Zed" } }),
      ],
      turns: [],
      items: [],
      refreshInMs: null,
    },
    [],
  );
  const zed = attentionAgentFilter(entries, "zed");
  expect(zed.agents).toEqual([
    { id: "amy", name: "Amy" },
    { id: "zed", name: "Zed" },
  ]);
  expect(zed.filter).toBe("zed");
  expect(zed.filtered.map((entry) => entry.id)).toEqual(["request:r1", "request:r3"]);
});

test("an agent filter with nothing waiting shows every agent", () => {
  const entries = attentionEntries(
    { requests: [request({ id: "r1" })], turns: [], items: [], refreshInMs: null },
    [],
  );
  for (const agentId of ["gone", undefined]) {
    const { filter, filtered } = attentionAgentFilter(entries, agentId);
    expect(filter).toBe("all");
    expect(filtered).toHaveLength(1);
  }
});
