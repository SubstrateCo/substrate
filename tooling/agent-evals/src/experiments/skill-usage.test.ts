import { skillInvocations, skillUsage } from "./skill-usage.ts";

test("skill invocations expose deduplicated IDs and outcomes without native contents", () => {
  expect(
    skillInvocations({
      nativeItems: [
        { itemId: "one", type: "tool", title: "Use skill · tasks" },
        { itemId: "two", type: "tool", title: "Use skill" },
        { itemId: "read", type: "read", title: "Read · SKILL.md" },
      ],
      nativeUpdates: [
        { itemId: "one", title: "Tool", status: "completed", summary: "private contents" },
        { itemId: "one", title: "Tool", status: "completed" },
        { itemId: "two", title: "Use skill · review", status: "failed" },
      ],
    }),
  ).toEqual([
    { itemId: "one", skill: "tasks", status: "completed" },
    { itemId: "two", skill: "review", status: "failed" },
  ]);
  expect(skillInvocations(null)).toEqual([]);
});
import { expect, test } from "bun:test";

test("skill usage ignores installed skills, workspace calls and private text", () => {
  const report = skillUsage([
    {
      record: {
        snapshots: [{ files: { skills: { "skills/tasks/SKILL.md": "private instructions" } } }],
        turns: [
          {
            text: "Use skill · tasks",
            calls: [{ tool: "skill", input: { name: "tasks" }, ok: true }],
            nativeItems: [{ itemId: "read", type: "read", title: "Read · SKILL.md" }],
            nativeUpdates: [],
          },
        ],
      },
    },
  ]);
  expect(report).toEqual({
    status: "unknown",
    skills: [],
    coverage: {
      runs: 1,
      runsWithTurns: 1,
      turns: 1,
      turnsWithNativeItems: 1,
      turnsWithNativeUpdates: 1,
      turnsWithEvidence: 0,
    },
  });
});

test("skill usage deduplicates starts and updates and retains identity through generic titles", () => {
  const report = skillUsage([
    {
      record: {
        turns: [
          {
            nativeItems: [
              { itemId: "one", type: "tool", title: "Use skill · tasks" },
              { itemId: "one", type: "tool", title: "Use skill · tasks" },
              { itemId: "two", type: "other", title: "Use skill · tasks" },
            ],
            nativeUpdates: [
              { itemId: "one", title: "Tool", status: "completed", summary: "private contents" },
              { itemId: "one", title: "Tool", status: "completed" },
              { itemId: "two", title: "Tool", status: "failed" },
            ],
          },
        ],
      },
    },
  ]);
  expect(report.skills).toEqual([{ skill: "tasks", observed: 2, completed: 1, failed: 1 }]);
  expect(report.coverage.turnsWithEvidence).toBe(1);
  expect(JSON.stringify(report)).not.toContain("private contents");
});

test("skill usage observes late names and scopes item IDs to each turn and run", () => {
  const turn = {
    nativeItems: [{ itemId: "one", type: "read", title: "Use skill" }],
    nativeUpdates: [
      { itemId: "one", title: "Use skill · review", status: "in_progress" },
      { itemId: "one", title: "Tool", status: "completed" },
      { itemId: "one", title: "Tool", summary: "private contents" },
    ],
  };
  const report = skillUsage([
    { scenario: "tools", record: { turns: [turn, turn] } },
    { scores: { learning: 1 }, record: { turns: [turn] } },
  ]);
  expect(report.status).toBe("observed");
  expect(report.skills).toEqual([{ skill: "review", observed: 3, completed: 3, failed: 0 }]);
  expect(report.coverage.turnsWithEvidence).toBe(3);
});

test("skill usage leaves unfinished and cancelled invocations without a fabricated outcome", () => {
  const report = skillUsage([
    {
      record: {
        turns: [
          {
            nativeItems: [
              { itemId: "one", type: "tool", title: "Use skill · tasks" },
              { itemId: "two", type: "tool", title: "Use skill · tasks" },
            ],
            nativeUpdates: [{ itemId: "two", status: "cancelled" }],
          },
        ],
      },
    },
  ]);
  expect(report.skills).toEqual([{ skill: "tasks", observed: 2, completed: 0, failed: 0 }]);
});

test("skill usage leaves malformed records and ambiguous labels unknown", () => {
  const titles = [
    "Use skill",
    "Use skill · private prose",
    "Run · echo 'Use skill · tasks'",
    `Use skill · ${"a".repeat(107)}.`,
    "Use skill · tasks\nprivate",
    "Use skill · tasks\n",
  ];
  const report = skillUsage([
    null,
    {},
    { turns: [{ nativeItems: [{ itemId: "ignored", type: "tool", title: "Use skill · tasks" }] }] },
    {
      record: {
        turns: [
          null,
          {
            nativeItems: [
              null,
              { itemId: "text", type: "text", title: "Use skill · private" },
              { type: "tool", title: "Use skill · no-id" },
              ...titles.map((title, index) => ({ itemId: String(index), type: "tool", title })),
            ],
          },
        ],
      },
    },
  ]);
  expect(report.status).toBe("unknown");
  expect(report.skills).toEqual([]);
  expect(report.coverage.runsWithTurns).toBe(1);
  expect(report.coverage.turns).toBe(1);
  expect(skillUsage([]).status).toBe("unknown");
});
