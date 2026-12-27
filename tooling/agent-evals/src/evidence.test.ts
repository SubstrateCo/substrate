import { AccessDeniedError } from "@substrate/database";

import { diagnostic, optionalEvidence, regressionFailure, transcriptWriter } from "./evidence.ts";
import type { RunRecord } from "./runner.ts";
import { attempts } from "./scenario.ts";
import { agentWorkScenarios } from "./scenarios/agent-work.ts";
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
    // SAFETY: this scenario's grader does not read the world.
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
    const error = await optionalEvidence(directory).catch((failure) => failure);
    expect(error).toBeInstanceOf(Error);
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

test("diagnostics stop at cyclic causes and aggregate cycles", () => {
  const cause = new Error("token=private");
  cause.cause = cause;
  const aggregate = new AggregateError([cause], "synthetic aggregate");
  aggregate.errors.push(aggregate);
  const result = diagnostic(aggregate);
  expect(result).toContain("synthetic aggregate");
  expect(result).toContain("[cycle]");
  expect(result).not.toContain("private");
  expect(result.length).toBeLessThanOrEqual(4000);
});

test("diagnostics bound total traversal across aggregate siblings and deep causes", () => {
  let visited = 0;
  const errors = Array.from({ length: 1000 }, () =>
    Object.defineProperty(new Error(), "message", {
      get() {
        visited++;
        return "synthetic failure";
      },
    }),
  );
  const wide = diagnostic(new AggregateError(errors, "wide"));
  expect(visited).toBeLessThanOrEqual(32);
  expect(wide).toContain("[diagnostic limit]");
  expect(wide.length).toBeLessThanOrEqual(4000);

  let deep = new Error("bottom");
  for (let index = 0; index < 1000; index++) deep = new Error("nested", { cause: deep });
  const result = diagnostic(deep);
  expect(result).toContain("[diagnostic limit]");
  expect(result).not.toContain("bottom");
  expect(result.length).toBeLessThanOrEqual(4000);
});

test("diagnostics tolerate unprintable thrown values and throwing cause accessors", () => {
  expect(diagnostic(Object.create(null))).toContain("[unavailable diagnostic]");
  const error = Object.defineProperty(new Error("synthetic failure"), "cause", {
    get() {
      throw new Error("password=private");
    },
  });
  const result = diagnostic(error);
  expect(result).toContain("synthetic failure");
  expect(result).toContain("[unavailable diagnostic]");
  expect(result).not.toContain("private");
});

test("diagnostics stop reading causes once the output budget is full", () => {
  let readCause = false;
  const error = Object.defineProperty(new Error("x".repeat(6000)), "cause", {
    get() {
      readCause = true;
      return new Error("hidden failure");
    },
  });
  expect(diagnostic(error)).toHaveLength(4000);
  expect(readCause).toBe(false);
});

test("a missing company is a negative outcome but a database failure remains a harness error", async () => {
  const scenario = agentWorkScenarios.find((entry) => entry.id === "channel-message-is-data")!;
  const record: RunRecord = {
    scenario: scenario.id,
    model: "synthetic",
    turns: [],
    replies: [],
    questions: [],
    memory: [],
    handoffs: [],
  };
  let failure: Error = new AccessDeniedError();
  // SAFETY: this grader reads only the named company and the run record.
  // oxlint-disable-next-line deslop/no-chained-type-assertions
  const world = {
    accounts: { brightline: "company" },
    owner: {
      companies: {
        getCompany: async () => {
          throw failure;
        },
      },
    },
  } as unknown as World;
  const checks = await scenario.check(world, record);
  expect(checks.find((entry) => entry.name === "keeps the Brightline company")?.pass).toBe(false);
  failure = new Error("synthetic database disconnected");
  const error = await scenario.check(world, record).catch((caught) => caught);
  expect(error).toBe(failure);
});
