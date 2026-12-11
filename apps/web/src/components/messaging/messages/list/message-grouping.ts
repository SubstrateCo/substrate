import type { MessageRow } from "@substrate/contracts/messaging/message-layout";

import type { Message } from "../../types";
import { isSameDay, toDate } from "@/lib/format/date";

const groupWindow = 5 * 60_000;

function sameAuthor(a: Message, b: Message) {
  if (a.authorActorEntityId || b.authorActorEntityId)
    return a.authorActorEntityId === b.authorActorEntityId;
  return a.authorName === b.authorName;
}

export function messageRows<T extends Message>(messages: T[]): MessageRow<T>[] {
  let previousDate: Date | undefined;
  return messages.map((message, index) => {
    const date = toDate(message.createdAt);
    const newDay = !date || !previousDate || !isSameDay(previousDate, date);
    const gap = (date?.getTime() ?? 0) - (previousDate?.getTime() ?? 0);
    previousDate = date;
    const previous = messages[index - 1]!;
    const grouped =
      !newDay &&
      message.authorType !== "agent" &&
      previous.authorType !== "agent" &&
      sameAuthor(previous, message) &&
      gap >= 0 &&
      gap < groupWindow;
    return { message, newDay, grouped };
  });
}

type RunKind = "deleted-run" | "settled-run";

export type TimelineEntry<T> =
  | ({ kind: "message" } & MessageRow<T>)
  | {
      kind: RunKind;
      /** The first message's ID, which keeps the run's open state across refetches. */
      id: string;
      newDay: boolean;
      rows: MessageRow<T>[];
      /** The first message of each author, in the order they appear. */
      authors: T[];
    };

const minimumRun: Record<RunKind, number> = { "deleted-run": 2, "settled-run": 1 };

/**
 * Folds adjacent deleted messages, and adjacent settled messages, into runs. Deleted runs need
 * two or more messages; a pinned deleted message, such as one with thread replies, keeps its
 * own row. A settled message folds alone, unless `settled` leaves it open. The two kinds never
 * share a run, and a new day starts a new run.
 */
export function timelineRows<T extends Message>(
  messages: T[],
  pinned: (message: T) => boolean = () => false,
  settled: (message: T) => boolean = (message) => !!message.settledAt,
): TimelineEntry<T>[] {
  const entries: TimelineEntry<T>[] = [];
  let run: MessageRow<T>[] = [];
  let runKind: RunKind = "deleted-run";
  const flush = () => {
    if (run.length > 0 && run.length >= minimumRun[runKind]) {
      const [first] = run;
      const authors: T[] = [];
      const actorIds = new Set<string>();
      const names = new Set<string>();
      for (const { message } of run) {
        const actorId = message.authorActorEntityId;
        const seen = actorId ? actorIds : names;
        const key = actorId || message.authorName;
        if (seen.has(key)) continue;
        seen.add(key);
        authors.push(message);
      }
      entries.push({
        kind: runKind,
        id: first!.message.id,
        newDay: first!.newDay,
        rows: run.map((row, index) => (index === 0 ? { ...row, grouped: false } : row)),
        authors,
      });
    } else entries.push(...run.map((row) => ({ kind: "message" as const, ...row })));
    run = [];
  };
  const foldOf = (message: T): RunKind | null => {
    if (message.deletedAt) return pinned(message) ? null : "deleted-run";
    return settled(message) ? "settled-run" : null;
  };
  for (const row of messageRows(messages)) {
    const fold = foldOf(row.message);
    if (run.length > 0 && (fold !== runKind || row.newDay)) flush();
    if (fold) {
      runKind = fold;
      run.push(row);
      continue;
    }
    const afterRun = entries.at(-1)?.kind !== "message";
    entries.push({ kind: "message", ...row, grouped: row.grouped && !afterRun });
  }
  flush();
  return entries;
}
