import {
  quotaManageUrl,
  quotaMeterLabel,
  quotaMeterValue,
  quotaWarning,
  quotaResetPassed,
} from "./quota";
import { expect, test } from "bun:test";

test("quota rows distinguish balances, percentages, spend caps and unknown amounts", () => {
  expect(quotaMeterValue({ meterId: "balance", remaining: 118.5, unit: "credits" })).toBe(
    "118.5 credits remaining",
  );
  expect(quotaMeterValue({ meterId: "weekly", usedPercent: 104 })).toBe("104% used");
  expect(quotaMeterValue({ meterId: "cap", used: 12.4, limit: 50, unit: "USD" })).toContain(
    "12.40",
  );
  expect(quotaMeterValue({ meterId: "unknown" })).toBe("Usage amount not reported");
  expect(quotaMeterValue({ meterId: "zero", usedPercent: 0 })).toBe("0% used");
});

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
