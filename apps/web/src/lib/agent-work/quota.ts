import type { QuotaMeter, QuotaPool, QuotaSnapshot } from "@substrate/contracts/harness-runtime";

export function quotaWarning(snapshot: QuotaSnapshot) {
  return snapshot.pools.some(
    (pool) =>
      pool.state === "exhausted" ||
      pool.meters.some(
        (meter) =>
          meter.status === "warning" ||
          meter.status === "exceeded" ||
          (!meter.status && meter.usedPercent !== undefined && meter.usedPercent >= 90),
      ),
  );
}

export function quotaPoolLabel(pool: QuotaPool) {
  return pool.label || "Usage allowance";
}

export function quotaResetPassed(resetsAt: string | undefined, now: number) {
  return resetsAt !== undefined && Date.parse(resetsAt) <= now;
}

export function quotaMeterLabel(meter: QuotaMeter) {
  if (meter.label) return meter.label;
  const windows = new Map([
    ["PT1M", "1-minute limit"],
    ["PT5H", "5-hour limit"],
    ["P7D", "Weekly limit"],
    ["P1M", "Monthly limit"],
  ]);
  return (meter.window && windows.get(meter.window)) || "Usage";
}

function amount(value: number, unit?: string) {
  if (unit && /^[A-Z]{3}$/.test(unit)) {
    try {
      return new Intl.NumberFormat(undefined, { style: "currency", currency: unit }).format(value);
    } catch {
      // An unknown currency is still safe to show as a reported unit.
    }
  }
  const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(value);
  return unit ? `${number} ${unit}` : number;
}

export function quotaMeterValue(meter: QuotaMeter) {
  if (meter.used !== undefined && meter.limit !== undefined)
    return `${amount(meter.used, meter.unit)} of ${amount(meter.limit, meter.unit)} used`;
  if (meter.remaining !== undefined) return `${amount(meter.remaining, meter.unit)} remaining`;
  if (meter.usedPercent !== undefined)
    return `${new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(meter.usedPercent)}% used`;
  if (meter.used !== undefined) return `${amount(meter.used, meter.unit)} used`;
  return "Usage amount not reported";
}

/** Provider links are untrusted content, never app navigation or arbitrary protocols. */
export function quotaManageUrl(url?: string) {
  if (!url) return undefined;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && !parsed.username && !parsed.password
      ? parsed.href
      : undefined;
  } catch {
    return undefined;
  }
}
