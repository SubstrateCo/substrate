import { output, turn } from "@substrate/contracts/agent-work/presentation/test-support";
import { turnEntry } from "@substrate/contracts/agent-work/presentation/work-console";

import { workEntryRow } from "./work-entry-row";
import { expect, test } from "bun:test";

test("history distinguishes completed work from a quiet check", () => {
  const completed = turn({ status: "completed", outcome: "replied" });
  const row = (value: typeof completed) =>
    workEntryRow(turnEntry(value, "Check the plan", undefined, [], true), "workspace", 0);
  expect(row(completed).status.label).toBe("Completed");
  expect(row(turn({ ...completed, outcome: "silent" })).status.label).toBe(
    "Checked · nothing to report",
  );
  expect(row(completed).actions).toBeUndefined();
});

test("the result opens the first navigable output rather than an earlier request", () => {
  const value = turn({
    outputs: [
      { kind: "request", id: "request", createdAt: "2026-11-08T10:00:00Z" },
      output("reply", "2026-11-08T10:01:00Z"),
      output("later-reply", "2026-11-08T10:02:00Z"),
    ],
  });
  const row = workEntryRow(turnEntry(value, "Check the plan", undefined, []), "workspace", 0);
  expect(row.result).toEqual({
    label: "Posted a message",
    link: {
      to: "/messages",
      search: { workspaceId: "workspace", conversationId: "conversation", messageId: "reply" },
    },
  });
});
