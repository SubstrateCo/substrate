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
  return messages.map((message, index) => {
    if (index === 0) return { message, newDay: true, grouped: false };
    const previous = messages[index - 1]!;
    const newDay = !isSameDay(previous.createdAt, message.createdAt);
    const gap =
      (toDate(message.createdAt)?.getTime() ?? 0) - (toDate(previous.createdAt)?.getTime() ?? 0);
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

export type TimelineEntry<T> =
  | ({ kind: "message" } & MessageRow<T>)
  | {
      kind: "deleted-run";
      /** The first message's ID, which keeps the run's open state across refetches. */
      id: string;
      newDay: boolean;
      rows: MessageRow<T>[];
      /** The first message of each author, in the order they appear. */
      authors: T[];
    };

const minimumRun = 2;

/**
 * Collapses two or more adjacent deleted messages into one run. A pinned deleted message,
 * such as one with thread replies, keeps its own row. A new day starts a new run.
 */
export function timelineRows<T extends Message>(
  messages: T[],
  pinned: (message: T) => boolean = () => false,
): TimelineEntry<T>[] {
  const entries: TimelineEntry<T>[] = [];
  let run: MessageRow<T>[] = [];
  const flush = () => {
    if (run.length >= minimumRun) {
      const [first] = run;
      const authors: T[] = [];
      for (const { message } of run)
        if (!authors.some((author) => sameAuthor(author, message))) authors.push(message);
      entries.push({
        kind: "deleted-run",
        id: first!.message.id,
        newDay: first!.newDay,
        rows: run.map((row, index) => (index === 0 ? { ...row, grouped: false } : row)),
        authors,
      });
    } else entries.push(...run.map((row) => ({ kind: "message" as const, ...row })));
    run = [];
  };
  for (const row of messageRows(messages)) {
    const collapsible = !!row.message.deletedAt && !pinned(row.message);
    if (run.length > 0 && (!collapsible || row.newDay)) flush();
    if (collapsible) {
      run.push(row);
      continue;
    }
    const afterRun = entries.at(-1)?.kind === "deleted-run";
    entries.push({ kind: "message", ...row, grouped: row.grouped && !afterRun });
  }
  flush();
  return entries;
}
