import { routineErrors, routineWriteDraft, type RoutineDraft } from "./routine-draft";
import { describe, expect, test } from "bun:test";

const valid: RoutineDraft = {
  name: "Weekly digest",
  prompt: "Summarize open threads.",
  cron: "0 9 * * 1",
  timezone: "Europe/Berlin",
  enabled: true,
};

describe("routine draft errors", () => {
  test("a complete draft has no errors", () => {
    expect(routineErrors(valid)).toEqual({});
  });

  test("names each invalid field in form order", () => {
    const errors = routineErrors({ ...valid, name: " ", prompt: "", cron: "0 9 *", timezone: "" });
    expect(Object.keys(errors)).toEqual(["name", "prompt", "cron", "timezone"]);
  });

  test("rejects text longer than the routine contract allows", () => {
    const errors = routineErrors({
      ...valid,
      name: "n".repeat(201),
      prompt: "p".repeat(20_001),
      cron: `0 9 * * ${"1,".repeat(50)}1`,
    });
    expect(errors).toEqual({
      name: "Use a routine name of 200 characters or fewer.",
      prompt: "Use 20,000 characters or fewer.",
      cron: "Use 100 characters or fewer.",
    });
  });

  test("rejects a time zone the runtime doesn't know", () => {
    expect(routineErrors({ ...valid, timezone: "Mars/Olympus" })).toEqual({
      timezone: "Choose a time zone.",
    });
  });
});

test("a duration resolves at save time", () => {
  const now = Date.parse("2026-11-30T09:00:00Z");
  expect(routineWriteDraft({ ...valid, expiresInDays: 37 }, now).expiresAt).toBe(
    "2027-01-06T09:00:00.000Z",
  );
});

test("invalid duration, deadline, and run counts have field errors", () => {
  expect(routineErrors({ ...valid, expiresInDays: 0, maxRuns: 1.5, expiresAt: "" })).toEqual({
    expiresAt: "Choose an end date.",
    maxRuns: "Enter a whole run count from 1 to 2,147,483,647.",
    expiresInDays: "Enter a whole number of days from 1 to 365,000.",
  });
});

test.each([
  { ending: "run count", expiresAt: null, maxRuns: 5 },
  { ending: "date", expiresAt: "2026-12-31T18:30:00.000Z", maxRuns: null },
  { ending: "date and run count", expiresAt: "2026-12-31T18:30:00.000Z", maxRuns: 5 },
  { ending: "never", expiresAt: null, maxRuns: null },
])("$ending writes only the selected routine limits", ({ expiresAt, maxRuns }) => {
  const draft = { ...valid, expiresInDays: null, expiresAt, maxRuns };
  expect(routineErrors(draft)).toEqual({});
  expect(routineWriteDraft(draft)).toEqual({
    ...valid,
    expiresAt,
    maxRuns,
  });
});

test("editing a saved duration changes the prompt without recomputing the deadline", () => {
  const saved = routineWriteDraft(
    { ...valid, expiresInDays: 37 },
    Date.parse("2026-11-30T09:00:00Z"),
  );
  expect(
    routineWriteDraft(
      { ...saved, prompt: "Summarize decisions too." },
      Date.parse("2026-12-05T09:00:00Z"),
    ),
  ).toEqual({
    ...valid,
    prompt: "Summarize decisions too.",
    expiresAt: saved.expiresAt,
    maxRuns: null,
  });
});
