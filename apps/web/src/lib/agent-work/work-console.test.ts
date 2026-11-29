import { item, request, turn } from "./test-support";
import { queueEntry, turnEntry, workSubject } from "./work-console";
import { expect, test } from "bun:test";

test("subjects remove routing tokens instead of exposing actor IDs in work titles", () => {
  expect(
    workSubject("@[agent:00000000-0000-0000-0000-000000000001] Review\n  the launch plan"),
  ).toBe("Review the launch plan");
  expect(workSubject("")).toBe("Agent work");
  expect(
    turnEntry(turn({ placeVisible: false }), "Secret launch plan", undefined, []).subject,
  ).toBe("A conversation you can’t open");
});

test("a finished turn with an unanswered request stays in Needs you rather than Running", () => {
  const finished = turn({ status: "completed", outcome: "asked" });
  expect(turnEntry(finished, "Launch audience", undefined, [request()]).group).toBe("Needs you");
  expect(
    turnEntry(finished, "Launch audience", undefined, [request({ status: "resolved" })], true)
      .group,
  ).toBe("History");
});

test("uncertain delivery needs a decision; normal waiting does not", () => {
  const queue = {
    sessionId: "session",
    subject: "Review the plan",
    items: [item()],
    waitReason: "pickup" as const,
    blockingTurnId: null,
  };
  expect(queueEntry(queue).group).toBe("Waiting");
  expect(queueEntry({ ...queue, waitReason: "uncertain" }).group).toBe("Needs you");
});
