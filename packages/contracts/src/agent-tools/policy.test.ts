import {
  POLICY_ROTATE_BELOW,
  POLICY_VERSION,
  policyChanges,
  policyChangesSince,
  runtimePolicy,
  managedPrefix,
} from "./policy.ts";
import { expect, test } from "bun:test";
import { createHash } from "node:crypto";

test("profile memory joins the epoch prefix only when there are entries", () => {
  const input = { agentName: "Ada", agentId: "agent", organizationId: "org" };
  const base = managedPrefix(input);
  expect(base.split(/^## /m).map((section) => section.split("\n")[0])).not.toContain(
    "What you remember",
  );
  expect(managedPrefix({ ...input, profileEntries: [] })).toBe(managedPrefix(input));
  expect(
    managedPrefix({ ...input, profileEntries: [{ id: "entry", text: "Use short replies." }] }),
  ).toBe(
    `${base.trimEnd()}\n\n## What you remember\n\nApply only relevant standing preferences. Verify current facts and watches against live records.\n\n- Use short replies. [entry]\n`,
  );
  expect(
    managedPrefix({
      ...input,
      profileEntries: [{ id: "private", text: "A preference.", originPrivate: true }],
    }),
  ).toBe(
    `${base.trimEnd()}\n\n## What you remember\n\nApply only relevant standing preferences. Verify current facts and watches against live records.\n\n- (private) A preference. [private]\n`,
  );
});

test("a fresh policy fits in 15,000 characters", () => {
  expect(runtimePolicy.length).toBeLessThanOrEqual(15000);
});

test("the policy text changes only together with POLICY_VERSION", () => {
  expect({
    version: POLICY_VERSION,
    hash: createHash("sha256").update(runtimePolicy).digest("hex"),
  }).toEqual({
    version: 67,
    hash: "96db0dd04ffa107da907a2413ccacd675030b9fdc1ab1267413b887bec731b70",
  });
});

test("every policy version that keeps sessions open says what changed", () => {
  const described = new Set(
    Object.entries(policyChanges).flatMap(([version, change]) =>
      Object.values(change).every((text) => text.trim()) ? [Number(version)] : [],
    ),
  );
  const silent: number[] = [];
  for (let version = POLICY_ROTATE_BELOW + 1; version <= POLICY_VERSION; version++)
    if (!described.has(version)) silent.push(version);
  expect(silent).toEqual([]);
  expect(POLICY_ROTATE_BELOW).toBeLessThanOrEqual(POLICY_VERSION);
});

test("current and future sessions receive no policy update", () => {
  expect(policyChangesSince(POLICY_VERSION)).toEqual([]);
  expect(policyChangesSince(POLICY_VERSION + 1)).toEqual([]);
});

test("each supported session receives the latest changed groups once in first-change order", () => {
  const changes: Record<number, Record<string, string>> = policyChanges;
  for (let version = POLICY_ROTATE_BELOW; version < POLICY_VERSION; version++) {
    const versions = Object.keys(changes)
      .map(Number)
      .filter((entry) => entry > version && entry <= POLICY_VERSION)
      .sort((a, b) => a - b);
    const groups = [...new Set(versions.flatMap((entry) => Object.keys(changes[entry]!)))];
    const current = groups.map((group) => {
      const latest = versions.findLast((entry) => Object.hasOwn(changes[entry]!, group))!;
      return changes[latest]![group]!;
    });
    const update = policyChangesSince(version);
    expect(update).toEqual([
      `Updates to your rules (policy version ${POLICY_VERSION}):\nThese rule groups replace their older versions.\n\n${current.join("\n\n")}`,
    ]);
    expect(update[0]!.length).toBeLessThanOrEqual(15000);
  }
});
