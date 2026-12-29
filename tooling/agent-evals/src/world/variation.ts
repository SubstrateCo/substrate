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
    "Found the spare projector remote! It's back in the drawer by reception.",
    "Coffee delivery is here, including decaf this time.",
    "Bike rack inspection is finished. All spaces are open again.",
    "Added a few reference books to the shared shelf. Feel free to borrow one.",
    "Printer paper is restocked. Extra boxes are in the supply cupboard.",
    "Quick heads-up: visitor badges are now at the front desk. Staff badges haven't changed.",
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
