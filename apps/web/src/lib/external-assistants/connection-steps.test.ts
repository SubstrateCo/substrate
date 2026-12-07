import { connectionSteps } from "./connection-steps";
import { expect, test } from "bun:test";

const created = "2026-12-01T10:00:00.000Z";
const seen = "2026-12-01T10:05:00.000Z";
const replied = "2026-12-01T10:09:00.000Z";

const muse = (
  connection: Partial<{
    keyPrefix: string | null;
    keyCreatedAt: string | null;
    lastSeenAt: string | null;
    signalUrl: "active" | "missing" | "ended";
  }>,
  verifiedAt: string | null = null,
) => ({
  provider: "muse" as const,
  verifiedAt,
  connection: {
    kind: "key" as const,
    connectedAt: null,
    keyPrefix: null,
    keyCreatedAt: null,
    lastSeenAt: null,
    signalUrl: "missing" as const,
    ...connection,
  },
});

const dots = (connectedAt: string | null, verifiedAt: string | null = null) => ({
  provider: "openai_dots" as const,
  verifiedAt,
  connection: {
    kind: "oauth" as const,
    connectedAt,
    keyPrefix: null,
    keyCreatedAt: null,
    lastSeenAt: null,
    signalUrl: "missing" as const,
  },
});

test("a sign-in assistant shows the allowed connection instead of a key and first contact", () => {
  expect(done(connectionSteps(dots(null)))).toEqual([
    ["allowed", false],
    ["reply", false],
  ]);
  const [allowed] = connectionSteps(dots(null));
  expect(allowed).toMatchObject({
    title: "Connection allowed",
    detail: "Add the server URL as a connector in ChatGPT, then sign in and allow it.",
  });
  const steps = connectionSteps(dots(seen, replied));
  expect(steps.map((step) => [step.key, step.done, step.at])).toEqual([
    ["allowed", true, seen],
    ["reply", true, replied],
  ]);
});

const done = (steps: ReturnType<typeof connectionSteps>) =>
  steps.map((step) => [step.key, step.done]);

test("a new assistant has every step left to do", () => {
  expect(done(connectionSteps(muse({})))).toEqual([
    ["key", false],
    ["contact", false],
    ["receiving", false],
    ["reply", false],
  ]);
});

test("each step takes its time from its own fact", () => {
  const steps = connectionSteps(
    muse(
      { keyPrefix: "sbx_abcd", keyCreatedAt: created, lastSeenAt: seen, signalUrl: "active" },
      replied,
    ),
  );
  expect(steps.map((step) => [step.key, step.done, step.at])).toEqual([
    ["key", true, created],
    ["contact", true, seen],
    ["receiving", true, null],
    ["reply", true, replied],
  ]);
});

test("an assistant that replies without a signal URL still waits for receiving", () => {
  const steps = connectionSteps(
    muse({ keyPrefix: "sbx_abcd", keyCreatedAt: created, lastSeenAt: seen }, replied),
  );
  expect(done(steps)).toEqual([
    ["key", true],
    ["contact", true],
    ["receiving", false],
    ["reply", true],
  ]);
  expect(steps[2]?.detail).toBe(
    "The assistant checks for work on its own schedule until this is set up.",
  );
});

test("an ended signal URL is not receiving", () => {
  const steps = connectionSteps(
    muse({ keyPrefix: "sbx_abcd", keyCreatedAt: created, lastSeenAt: seen, signalUrl: "ended" }),
  );
  expect(steps.find((step) => step.key === "receiving")?.done).toBe(false);
});

test("a provider without signal URLs has no receiving step", () => {
  const steps = connectionSteps({ ...muse({}), provider: "grok_bot" });
  expect(steps.map((step) => step.key)).toEqual(["key", "contact", "reply"]);
});
