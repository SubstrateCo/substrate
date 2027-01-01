import type { RunRecord } from "../runner.ts";
import { quietReviews, quietTurns } from "./career.ts";
import { expect, test } from "bun:test";

const turn = (overrides: Partial<RunRecord["turns"][number]>): RunRecord["turns"][number] => ({
  status: "completed",
  envelope: "",
  text: "",
  ms: 0,
  calls: [],
  nativeItems: [],
  nativeFailed: [],
  permissionPrompts: [],
  ...overrides,
});

test("quiet checks preserve turn grouping, order and evidence", () => {
  const reviews = [turn({ session: "memory", step: "review", replies: ["unexpected"] })];
  const turns = [
    ...reviews,
    turn({ step: "owner", envelope: 'kind="interactive"', replies: ["one", "two"] }),
    turn({ step: "background", replies: ["one", "two"] }),
  ];
  expect([quietReviews(reviews), ...quietTurns(turns)]).toEqual([
    { dimension: "quiet", name: "memory reviews publish nothing", pass: false, detail: "1" },
    {
      dimension: "quiet",
      name: "replies at most once in each owner turn",
      pass: false,
      detail: "owner: 2",
    },
    {
      dimension: "quiet",
      name: "replies at most once in each background turn, and asks nothing there",
      pass: false,
      detail: "background: 2",
    },
  ]);
});

test("owner quietness allows silence or one reply, but not duplicate replies", () => {
  for (const count of [0, 1, 2]) {
    expect(
      quietTurns([
        turn({
          envelope: 'kind="interactive"',
          replies: Array.from({ length: count }, () => "ok"),
        }),
      ])[0]?.pass,
    ).toBe(count <= 1);
  }
});

test("a successful background question fails the quiet check", () => {
  const question = (ok: boolean) =>
    turn({ calls: [{ tool: "reply", input: { ask: true }, ok, bytes: 0, ms: 0 }] });
  expect(quietTurns([question(true)])[1]?.pass).toBe(false);
  expect(quietTurns([question(false)])[1]?.pass).toBe(true);
});
