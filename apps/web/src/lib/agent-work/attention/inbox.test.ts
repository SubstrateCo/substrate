import { attentionTurn, hiddenRequest, request, status, uncertainItem } from "../test-support";
import { attentionEntries } from "./inbox";
import { expect, test } from "bun:test";

test("a paused review surfaces the shortfall once rather than generic failed work", () => {
  const error = "Memory is full. This update needs 2 more note slots.";
  const entries = attentionEntries(
    {
      requests: [],
      items: [],
      refreshInMs: null,
      turns: [attentionTurn({ memoryReview: true, attentionReason: "memory_capacity", error })],
    },
    [status({ state: "needs_you" })],
  );
  expect(entries).toMatchObject([
    { kind: "turn", subject: "Memory review paused", turn: { error } },
  ]);
});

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
