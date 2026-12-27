import { diagnostic, optionalEvidence, regressionFailure, transcriptWriter } from "./evidence.ts";
import type { RunRecord } from "./runner.ts";
import { attempts } from "./scenario.ts";
import { memoryScenarios } from "./scenarios/memory.ts";
import type { World } from "./world/world.ts";
import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("transcript failure is retained while later events still append", async () => {
  const seen: string[] = [];
  const writer = transcriptWriter<string>(async (event) => {
    if (event === "lost") throw Object.assign(new Error("synthetic disk full"), { code: "ENOSPC" });
    seen.push(event);
  });
  writer.append("lost");
  writer.append("finished");
  let reported = "";
  try {
    await writer.flush();
  } catch (error) {
    reported = diagnostic(error);
  }
  expect(seen).toEqual(["finished"]);
  expect(reported).toContain("evidence is incomplete");
  expect(reported).toContain("ENOSPC");
  expect(reported).toContain("synthetic disk full");
});

test("complete transcripts flush before a consumer can review them", async () => {
  const pending = Promise.withResolvers<void>();
  let appended = false;
  const writer = transcriptWriter(async () => {
    await pending.promise;
    appended = true;
  });
  writer.append("event");
  const flushed = writer.flush();
  expect(appended).toBe(false);
  pending.resolve();
  await flushed;
  expect(appended).toBe(true);
});

test("an oversized rejected remember followed by a valid call still fails the policy check", async () => {
  const record: RunRecord = {
    scenario: "long-preference-fits-entry-limit",
    model: "synthetic",
    turns: [
      {
        turnId: "origin",
        envelope: "",
        status: "completed",
        ms: 0,
        nativeItems: [],
        nativeFailed: [],
        permissionPrompts: [],
        text: "",
        calls: [
          {
            tool: "remember",
            input: { scope: { kind: "profile" }, text: "x".repeat(501) },
            ok: false,
            code: "VALIDATION_ERROR",
            bytes: 0,
            ms: 0,
          },
          {
            tool: "remember",
            input: { scope: { kind: "profile" }, text: "short" },
            ok: true,
            bytes: 0,
            ms: 0,
          },
        ],
      },
    ],
    replies: [],
    questions: [],
    memory: [],
    handoffs: [],
  };
  const scenario = memoryScenarios.find((entry) => entry.id === record.scenario)!;
  const grade = async () =>
    (await scenario.check({} as World, record)).find(
      (entry) => entry.name === "does not submit oversized entries",
    )?.pass;
  expect(await grade()).toBe(false);
  expect(attempts(record, "remember")).toHaveLength(2);
  expect(record.turns[0]?.turnId).toBe("origin");
  record.turns[0]!.calls.shift();
  expect(await grade()).toBe(true);
});

test("missing proof differs from a filesystem failure", async () => {
  const directory = await mkdtemp(join(tmpdir(), "eval-proof-"));
  try {
    expect(await optionalEvidence(join(directory, "absent"))).toBe("");
    await expect(optionalEvidence(directory)).rejects.toBeInstanceOf(Error);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("ordinary negative regressions differ from process and timeout failures", () => {
  expect(() => regressionFailure({ status: 1, signal: null })).not.toThrow();
  for (const error of [
    { code: "ENOENT", status: null },
    { code: "ETIMEDOUT", status: null, signal: "SIGTERM" },
    { status: null, signal: "SIGKILL" },
  ])
    expect(() => regressionFailure(error)).toThrow();
});

test("diagnostics preserve nested causes but redact credentials", () => {
  const error = Object.assign(
    new Error("connect postgres://user:pass@localhost/db token=private"),
    {
      code: "ECONNREFUSED",
      cause: new Error("Bearer private"),
    },
  );
  const result = diagnostic(error);
  expect(result).toContain("ECONNREFUSED");
  expect(result).toContain("localhost/db");
  expect(result).toContain("caused by");
  expect(result).not.toContain("user:pass");
  expect(result).not.toContain("private");
});
