import type { QuotaMeter, QuotaPool, QuotaSnapshot } from "@substrate/contracts/harness-runtime";

/** An empty credit balance can coexist with included usage. Keep spend caps separate. */
export function separateCreditBalance(pool: QuotaPool, snapshot: QuotaSnapshot) {
  const [balance] = pool.meters;
  return (
    pool.meters.length === 1 &&
    balance?.unit === "credits" &&
    balance.remaining === 0 &&
    balance.limit === undefined &&
    !balance.resetsAt &&
    !balance.window &&
    snapshot.pools.some(
      (other) =>
        other.state === "available" &&
        other.meters.some((meter) => meter.window && meter.unit !== "credits"),
    )
  );
}

export function quotaWarning(snapshot: QuotaSnapshot) {
  return snapshot.pools.some(
    (pool) =>
      !separateCreditBalance(pool, snapshot) &&
      (pool.state === "exhausted" ||
        pool.meters.some(
          (meter) =>
            meter.status === "warning" ||
            meter.status === "exceeded" ||
            (!meter.status && meter.usedPercent !== undefined && meter.usedPercent >= 90),
        )),
  );
}

export function quotaPoolLabel(pool: QuotaPool) {
  return pool.label || "Usage allowance";
}

export function quotaResetPassed(resetsAt: string, now: number) {
  return Date.parse(resetsAt) <= now;
}

const windowLabels = new Map([
  ["PT1M", "1-minute limit"],
  ["PT5H", "5-hour limit"],
  ["P7D", "Weekly limit"],
  ["P1M", "Monthly limit"],
]);

const numberFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
const percentFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const currencyFormats = new Map<string, Intl.NumberFormat | null>();

function currencyFormat(currency: string) {
  let formatter = currencyFormats.get(currency);
  if (formatter === undefined) {
    try {
      formatter = new Intl.NumberFormat(undefined, { style: "currency", currency });
    } catch {
      // An unknown currency is still safe to show as a reported unit.
      formatter = null;
    }
    currencyFormats.set(currency, formatter);
  }
  return formatter;
}

export function quotaMeterLabel(meter: QuotaMeter) {
  if (meter.label) return meter.label;
  if (meter.unit === "credits" && !meter.window && meter.remaining !== undefined)
    return "Credit balance";
  return (meter.window && windowLabels.get(meter.window)) || "Usage";
}

function amount(value: number, unit?: string) {
  if (unit && /^[A-Z]{3}$/.test(unit)) {
    const formatter = currencyFormat(unit);
    if (formatter) return formatter.format(value);
  }
  const number = numberFormat.format(value);
  return unit ? `${number} ${unit}` : number;
}

export function quotaMeterValue(meter: QuotaMeter) {
  if (meter.used !== undefined && meter.limit !== undefined)
    return `${amount(meter.used, meter.unit)} of ${amount(meter.limit, meter.unit)} used`;
  if (meter.remaining !== undefined) return `${amount(meter.remaining, meter.unit)} remaining`;
  if (meter.usedPercent !== undefined) return `${percentFormat.format(meter.usedPercent)}% used`;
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
