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
  expect(managedPrefix(input)).not.toContain("## What you remember");
  expect(managedPrefix({ ...input, profileEntries: [] })).toBe(managedPrefix(input));
  expect(
    managedPrefix({ ...input, profileEntries: [{ id: "entry", text: "Use short replies." }] }),
  ).toContain(
    "## What you remember\n\nYour owner gave you these rules. They hold in every conversation until your owner changes them.\n\n- Use short replies. [entry]",
  );
  expect(
    managedPrefix({
      ...input,
      profileEntries: [{ id: "private", text: "A preference.", originPrivate: true }],
    }),
  ).toContain("- (private) A preference. [private]");
});

test("a fresh policy fits in 15,000 characters", () => {
  expect(runtimePolicy.length).toBeLessThanOrEqual(15000);
});

test("the policy text changes only together with POLICY_VERSION", () => {
  expect({
    version: POLICY_VERSION,
    hash: createHash("sha256").update(runtimePolicy).digest("hex"),
  }).toEqual({
    version: 47,
    hash: "cca242440faf1fbf4e278d647e16a72a82c6950cb7dad4bc1322f14a9c5783d3",
  });
});

test("every policy version that keeps sessions open says what changed", () => {
  const described = new Set(
    Object.entries(policyChanges).flatMap(([version, change]) =>
      change.trim() ? [Number(version)] : [],
    ),
  );
  const silent: number[] = [];
  for (let version = POLICY_ROTATE_BELOW + 1; version <= POLICY_VERSION; version++)
    if (!described.has(version)) silent.push(version);
  expect(silent).toEqual([]);
  expect(POLICY_ROTATE_BELOW).toBeLessThanOrEqual(POLICY_VERSION);
});

test("a session reads each update it missed once, oldest first", () => {
  const missed = policyChangesSince(POLICY_ROTATE_BELOW);
  expect(missed).toHaveLength(POLICY_VERSION - POLICY_ROTATE_BELOW);
  expect(missed.map((update) => update.split("\n")[0])).toEqual(
    missed.map(
      (_, index) => `Updates to your rules (policy version ${POLICY_ROTATE_BELOW + index + 1}):`,
    ),
  );
  expect(policyChangesSince(POLICY_VERSION)).toEqual([]);
});

test("open sessions receive the complete hybrid tool rules", () => {
  const tools = runtimePolicy.split("## Tools\n\n")[1]!.split("\n\n## Replying")[0]!;
  expect(policyChangesSince(31)[0]).toBe(
    `Updates to your rules (policy version 32):\n## Tools\n\n${tools}`,
  );
});
