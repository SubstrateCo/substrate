import {
  quotaManageUrl,
  quotaMeterLabel,
  quotaWarning,
  quotaResetPassed,
} from "./quota";
import { expect, test } from "bun:test";

test("meter IDs do not imply window length and unknown status stays neutral", () => {
  expect(quotaMeterLabel({ meterId: "primary", window: "P7D" })).toBe("Weekly limit");
  expect(
    quotaWarning({
      pools: [{ poolId: "plan", meters: [{ meterId: "m", usedPercent: 99, status: "_custom" }] }],
    }),
  ).toBe(false);
  expect(
    quotaWarning({ pools: [{ poolId: "plan", meters: [{ meterId: "m", usedPercent: 92 }] }] }),
  ).toBe(true);
});

test("manage usage accepts only credential-free HTTPS URLs", () => {
  expect(quotaManageUrl("https://claude.ai/settings/usage")).toBe(
    "https://claude.ai/settings/usage",
  );
  for (const url of [
    "javascript:alert(1)",
    "file:///C:/secret",
    "http://example.com",
    "https://user:pass@example.com",
    "bad",
  ])
    expect(quotaManageUrl(url)).toBeUndefined();
});

test("a passed reset is stale data, not proof that the allowance recovered", () => {
  const resetsAt = "2026-12-18T09:00:00Z";
  const now = Date.parse(resetsAt);
  expect(quotaResetPassed(resetsAt, now - 1)).toBe(false);
  expect(quotaResetPassed(resetsAt, now)).toBe(true);
  expect(quotaResetPassed(undefined, now)).toBe(false);
});
