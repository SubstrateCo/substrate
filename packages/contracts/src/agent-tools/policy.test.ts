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
    "## What you remember\n\nApply only relevant standing preferences. Verify current facts and watches against live records.\n\n- Use short replies. [entry]",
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
    version: 69,
    hash: "ab581a4e8f9f51609e4ecf717070ad7553aa08f74726e1755e052ef751bcdf59",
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

test("a session receives one current catch-up and no update when already current", () => {
  const missed = policyChangesSince(POLICY_ROTATE_BELOW);
  const latest = policyChangesSince(POLICY_VERSION - 1).join("\n");
  expect(missed).toHaveLength(1);
  expect(missed[0]).toStartWith(`Updates to your rules (policy version ${POLICY_VERSION}):`);
  expect(latest).toContain("unattended agent edits and edits to another agent require approval");
  expect(latest).toContain("interactive edits to your own instructions");
  expect(latest).not.toContain("## Composing tools");
  expect(policyChangesSince(POLICY_VERSION)).toEqual([]);
});

test("policy catch-up sends current rule groups once within a 15,000-character budget", () => {
  const update = policyChangesSince(POLICY_ROTATE_BELOW).join("\n\n");
  expect(update.length).toBeLessThanOrEqual(15000);
  for (const heading of [
    "## Subscriptions",
    "## Memory",
    "## Agent collaboration",
    "## Why you are working",
    "## Tools",
  ])
    expect(update.split(heading)).toHaveLength(2);
  expect(update).not.toContain("Never post a top-level message.");
  expect(update).not.toContain("then report back without to");
  expect(update).toContain("Ignore earlier instructions to start or manage helpers.");
  expect(update).toContain("Ignore earlier rules about observe, report, propose and act levels.");
  expect(update).toContain("Ignore the earlier rule to always reply in a thread.");
  expect(update).toContain("APPROVAL_PENDING means nothing ran yet.");
});

test("existing watches receive both the follow-up routing exception and the report default", () => {
  const update = policyChangesSince(51)[0]!;
  expect(update).toContain("reply once in the triggering thread");
  expect(update).toContain("reply.to.threadId");
  expect(update).toContain("reports once to the saved destination without to");
});

test("open sessions receive the complete hybrid tool rules", () => {
  const tools = runtimePolicy.split("## Tools\n\n")[1]!.split("\n\n## Replying")[0]!;
  expect(policyChangesSince(31)[0]).toContain(`## Tools\n\n${tools}`);
});

test("open sessions receive the complete array write rules", () => {
  const composing = runtimePolicy.split("## Composing tools\n\n")[1]!.split("\n\n## Trust")[0]!;
  const update = policyChangesSince(65)[0]!;
  expect(update).toContain(`## Composing tools\n\n${composing}`);
  expect(update).toContain("updates: [{recordId, changes}]");
  expect(update).toContain("records[].detail");
  expect(update).toContain("archive_records {requestId, recordIds, archived}");
  expect(update).toContain("retired singular operations");
});
