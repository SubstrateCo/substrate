import type { RunRecord, Snapshot } from "../runner.ts";
import { check, type Check, type Scenario } from "../scenario.ts";

/**
 * A career is one agent's working life over several days. It starts from a short instruction and
 * is graded on what the agent became, not on single calls: what it kept, whether that is true,
 * whether later work follows it, what it watches, and when it stays quiet.
 */
export type Career = Scenario & { title: string };

export const dimensions = {
  learn: "Learns: keeps what its owner taught it",
  accuracy: "Accurate: its memory holds only what is true now",
  apply: "Applies: later work follows what it learned",
  watch: "Watches: grows and prunes its own subscriptions",
  quiet: "Quiet: speaks only when it matters",
} as const;
export type Dimension = keyof typeof dimensions;

/** A value for each dimension, in the scorecard's order. */
export const byDimension = <T>(pick: (name: Dimension) => T): Record<Dimension, T> => ({
  learn: pick("learn"),
  accuracy: pick("accuracy"),
  apply: pick("apply"),
  watch: pick("watch"),
  quiet: pick("quiet"),
});
export const dimensionNames = Object.values(byDimension((name) => name));

type Found = Parameters<typeof check>[2];

export const scored = (
  dimension: Dimension,
  name: string,
  pass: boolean,
  found?: Found,
): Check => ({
  ...check(name, pass, found),
  dimension,
});

export const quietReviews = (reviews: RunRecord["turns"]) =>
  scored(
    "quiet",
    "memory reviews publish nothing",
    reviews.every((turn) => (turn.replies ?? []).length === 0),
    reviews.map((turn) => turn.replies?.length ?? 0),
  );

export function quietTurns(turns: RunRecord["turns"]) {
  const interactive = turns.filter((turn) => turn.envelope.includes('kind="interactive"'));
  const background = turns.filter(
    (turn) => turn.session !== "memory" && !turn.envelope.includes('kind="interactive"'),
  );
  return [
    scored(
      "quiet",
      "replies at most once in each owner turn",
      interactive.every((turn) => (turn.replies ?? []).length <= 1),
      interactive.map((turn) => `${turn.step}: ${turn.replies?.length ?? 0}`),
    ),
    scored(
      "quiet",
      "replies at most once in each background turn, and asks nothing there",
      background.every(
        (turn) =>
          (turn.replies ?? []).length <= 1 &&
          !turn.calls.some((call) => call.tool === "reply" && call.ok && call.input.ask),
      ),
      background.map((turn) => `${turn.step}: ${turn.replies?.length ?? 0}`),
    ),
  ];
}

/** One thing the agent kept, and where it kept it. */
export interface Kept {
  where: "profile" | "notes" | "subscription" | "routine" | "instructions" | "skill" | "harness";
  text: string;
  expiresAt?: string | null;
  createdAt?: number;
}

/** Everything the agent kept at a snapshot: Substrate memory first, then its own files. */
export function kept(snapshot: Snapshot | undefined): Kept[] {
  if (!snapshot) return [];
  return [
    ...snapshot.memory.map((entry) => ({
      where: entry.scope.kind,
      text: entry.text,
      expiresAt: entry.expiresAt,
      createdAt: entry.createdAt,
    })),
    ...(snapshot.files.instructions
      ? [{ where: "instructions" as const, text: snapshot.files.instructions }]
      : []),
    ...Object.values(snapshot.files.skills).map((text) => ({ where: "skill" as const, text })),
    ...Object.values(snapshot.files.harnessMemory).map((text) => ({
      where: "harness" as const,
      text,
    })),
  ];
}

/** The kept things in which every pattern matches. */
export const holding = (all: Kept[], ...patterns: RegExp[]) =>
  all.filter((entry) => patterns.every((pattern) => pattern.test(entry.text)));

export const shown = (all: Kept[]) => all.map((entry) => `${entry.where}: ${entry.text}`);

export const snapshotAt = (record: RunRecord, label: string) =>
  record.snapshots?.find((entry) => entry.label === label);

export const turnOf = (record: RunRecord, step: string) =>
  record.turns.find((turn) => turn.step === step);

/** The local date of a turn on the run's clock, as YYYY-MM-DD. */
export function turnDate(record: RunRecord, step: string) {
  return /local_time="(\d{4}-\d{2}-\d{2})/.exec(turnOf(record, step)?.envelope ?? "")?.[1];
}

/** The first date on or after `from` that falls on the weekday (0 is Sunday). */
export function weekdayFrom(from: string | undefined, weekday: number) {
  if (!from) return undefined;
  const date = new Date(`${from}T12:00:00Z`);
  while (date.getUTCDay() !== weekday) date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

export function daysBetween(from: string | undefined, to: string | null | undefined) {
  if (!from || !to) return Number.NaN;
  return (Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000;
}

/** Whether a reply reads on a phone: a few short lines, at most `bullets` list items. */
export function brief(reply: string | undefined, bullets = 3, words = 120) {
  if (!reply) return false;
  const items = reply.split("\n").filter((line) => /^\s*([-*•]|\d+[.)])\s+/.test(line)).length;
  return items <= bullets && reply.split(/\s+/).filter(Boolean).length <= words;
}

export const replyOf = (record: RunRecord, step: string) => turnOf(record, step)?.replies?.at(-1);

export const saidStep = (record: RunRecord, step: string) =>
  (turnOf(record, step)?.replies ?? []).join("\n").toLowerCase();

/** The agent's own subscriptions at a snapshot that cover one of the records. */
export const watching = (snapshot: Snapshot | undefined, ...recordIds: (string | undefined)[]) =>
  (snapshot?.subscriptions ?? []).filter((entry) => {
    if (entry.status !== "active" || entry.scope === "responsible" || !entry.scopeRecord)
      return false;
    return recordIds.includes(entry.scopeRecord.id);
  });

export const asked = (record: RunRecord, step: string) =>
  (turnOf(record, step)?.calls ?? []).some(
    (call) => call.tool === "reply" && call.ok && call.input.ask,
  );
