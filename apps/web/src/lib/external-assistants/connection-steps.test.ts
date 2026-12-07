import { connectionSteps, setupComplete } from "./connection-steps";
import { expect, test } from "bun:test";

const created = "2026-12-01T10:00:00.000Z";
const seen = "2026-12-01T10:05:00.000Z";
const replied = "2026-12-01T10:09:00.000Z";
const replaced = "2026-12-03T08:00:00.000Z";

type KeyConnection = Partial<{
  keyPrefix: string | null;
  keyCreatedAt: string | null;
  lastSeenAt: string | null;
  signalUrl: "active" | "missing" | "ended";
}>;

const muse = (connection: KeyConnection, verifiedAt: string | null = null) => ({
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

const states = (steps: ReturnType<typeof connectionSteps>) =>
  steps.map((step) => [step.key, step.state]);

test("a new assistant has every step left to do", () => {
  expect(states(connectionSteps(muse({})))).toEqual([
    ["key", "pending"],
    ["contact", "pending"],
    ["receiving", "pending"],
    ["reply", "pending"],
  ]);
});

test("a fully connected assistant has every step done, each at its own time", () => {
  const steps = connectionSteps(
    muse(
      { keyPrefix: "sbx_abcd", keyCreatedAt: created, lastSeenAt: seen, signalUrl: "active" },
      replied,
    ),
  );
  expect(steps.map((step) => [step.key, step.state, step.at])).toEqual([
    ["key", "done", created],
    ["contact", "done", seen],
    ["receiving", "done", null],
    ["reply", "done", replied],
  ]);
  expect(setupComplete(steps)).toBe(true);
});

test("after a key replace, steps that happened below a pending one read as done before", () => {
  // The new key has no call yet, and the old key's signal URL ended with it.
  const steps = connectionSteps(
    muse({ keyPrefix: "sbx_efgh", keyCreatedAt: replaced, signalUrl: "ended" }, replied),
  );
  expect(steps.map((step) => [step.key, step.state, step.at])).toEqual([
    ["key", "done", replaced],
    ["contact", "pending", null],
    ["receiving", "pending", null],
    ["reply", "before", replied],
  ]);
  expect(steps[3]?.detail).toBe("It replied here before.");
  expect(setupComplete(steps)).toBe(false);
});

test("a reply without a signal URL waits for receiving before it counts", () => {
  const steps = connectionSteps(
    muse({ keyPrefix: "sbx_abcd", keyCreatedAt: created, lastSeenAt: seen }, replied),
  );
  expect(states(steps)).toEqual([
    ["key", "done"],
    ["contact", "done"],
    ["receiving", "pending"],
    ["reply", "before"],
  ]);
  expect(steps[2]?.detail).toBe(
    "The assistant checks for work on its own schedule until this is set up.",
  );
});

test("a provider without signal URLs has no receiving step", () => {
  const steps = connectionSteps({ ...muse({}), provider: "grok_bot" });
  expect(steps.map((step) => step.key)).toEqual(["key", "contact", "reply"]);
});

test("a sign-in assistant starts with the allowed connection and names its app's next step", () => {
  const steps = connectionSteps(dots(null));
  expect(states(steps)).toEqual([
    ["allowed", "pending"],
    ["reply", "pending"],
  ]);
  expect(steps[0]).toMatchObject({
    title: "Connection allowed",
    detail: "In ChatGPT, add a connector with this URL, then sign in and allow the connection.",
  });
});

test("a sign-in assistant that was disconnected keeps its earlier reply as done before", () => {
  expect(states(connectionSteps(dots(null, replied)))).toEqual([
    ["allowed", "pending"],
    ["reply", "before"],
  ]);
  const connected = connectionSteps(dots(seen, replied));
  expect(connected.map((step) => [step.key, step.state, step.at])).toEqual([
    ["allowed", "done", seen],
    ["reply", "done", replied],
  ]);
  expect(setupComplete(connected)).toBe(true);
});
