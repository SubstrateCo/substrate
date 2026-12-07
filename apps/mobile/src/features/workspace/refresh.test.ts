import { attentionRefetchMs, needsYouRefetchMs } from "./refresh";
import { describe, expect, test } from "bun:test";

describe("refreshes without a hint", () => {
  test("attention reads again just after the next local day starts, not on a poll", () => {
    const now = new Date(2026, 11, 6, 23, 0, 0);
    const summary = { organizations: [{ organizationId: "org" }] };
    expect(attentionRefetchMs(now, summary, "org")).toBe(60 * 60_000 + 1_000);
  });

  test("attention that counts other workspaces also reads every 10 minutes", () => {
    const now = new Date(2026, 11, 6, 9, 0, 0);
    const summary = { organizations: [{ organizationId: "org" }, { organizationId: "other" }] };
    expect(attentionRefetchMs(now, summary, "org")).toBe(10 * 60_000);
  });

  test("a far day boundary waits at most 6 hours, below the timer limit", () => {
    const now = new Date(2026, 11, 6, 0, 0, 30);
    expect(attentionRefetchMs(now, undefined, "org")).toBe(6 * 60 * 60_000);
  });

  test("Needs you reads again only after a listed request expires", () => {
    expect(needsYouRefetchMs(10_000, { data: { refreshInMs: null }, dataUpdatedAt: 0 })).toBe(
      false,
    );
    expect(needsYouRefetchMs(10_000, { data: undefined, dataUpdatedAt: 0 })).toBe(false);
    expect(needsYouRefetchMs(10_000, { data: { refreshInMs: 30_000 }, dataUpdatedAt: 5_000 })).toBe(
      26_000,
    );
  });
});
