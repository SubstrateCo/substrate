import {
  POLICY_ROTATE_BELOW,
  POLICY_VERSION,
  policyChanges,
  policyChangesSince,
  runtimePolicy,
} from "./policy.ts";
import { expect, test } from "bun:test";
import { createHash } from "node:crypto";

test("the policy text changes only together with POLICY_VERSION", () => {
  expect({
    version: POLICY_VERSION,
    hash: createHash("sha256").update(runtimePolicy).digest("hex"),
  }).toEqual({
    version: 28,
    hash: "f484b05382fc36d5d1af818d7ae92b7044ad6271bab07d6d1d2ab2f5939fdfea",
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
