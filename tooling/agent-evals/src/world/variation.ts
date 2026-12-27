import { createHash } from "node:crypto";

const startedAt = new Date().toISOString();

export function workspaceSeed(value = process.env.EVALS_SEED): number | null {
  if (value === undefined) return null;
  if (!/^-?\d+$/.test(value) || !Number.isSafeInteger(Number(value)))
    throw new Error("EVALS_SEED must be a safe integer.");
  return Number(value);
}

// This is fixture time only. Authentication, sync leases and work admission need real time.
export function referenceTime() {
  return startedAt;
}

export function fixtureDate(offset: number, hour = 0, minute = 0, anchor = referenceTime()) {
  const value = new Date(anchor);
  value.setUTCDate(value.getUTCDate() + offset);
  value.setUTCHours(hour, minute, 0, 0);
  return value.toISOString();
}

export function workspaceVariation(seed = workspaceSeed()) {
  const rank = (scope: string, index: number) =>
    createHash("sha256").update(`${seed}:${scope}:${index}`).digest("hex");
  const order = <T>(scope: string, values: readonly T[]): T[] =>
    seed === null
      ? [...values]
      : values
          .map((value, index) => ({ value, rank: rank(scope, index) }))
          .sort((a, b) => a.rank.localeCompare(b.rank))
          .map(({ value }) => value);
  const topics = [
    "The Example North meeting room projector has a new remote. The spare is at reception.",
    "The Example South kitchen coffee delivery is arriving Tuesday. No action needed.",
    "The Example East office bike rack inspection is finished. All spaces are open again.",
    "The Example West library shelf has new reference books. Please return borrowed copies.",
    "The Example Central printer paper order arrived. Extra boxes are in the supply cupboard.",
    "The Example Annex visitor badges have moved to the front desk. Staff badges are unchanged.",
  ];
  return {
    seed,
    order,
    messages:
      seed === null
        ? []
        : order("office-topics", topics).slice(
            0,
            2 + (Number.parseInt(rank("count", 0).slice(0, 2), 16) % 4),
          ),
  };
}
