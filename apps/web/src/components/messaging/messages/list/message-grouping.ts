import type { MessageRow } from "@substrate/contracts/messaging/message-layout";

import type { Message } from "@/api/messaging/requests";
import { isSameDay, toDate } from "@/lib/format/date";

export type GroupingMessage = Pick<Message, "id" | "authorName" | "createdAt"> &
  Partial<Pick<Message, "authorType" | "deletedAt" | "settledAt">> & {
    authorActorEntityId?: string | null;
  };

const groupWindow = 5 * 60_000;

function sameAuthor(a: GroupingMessage, b: GroupingMessage) {
  if (a.authorActorEntityId || b.authorActorEntityId)
    return a.authorActorEntityId === b.authorActorEntityId;
  return a.authorName === b.authorName;
}

export function messageRows<T extends GroupingMessage>(messages: T[]): MessageRow<T>[] {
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

/**
 * Folds adjacent deleted messages, and adjacent settled messages, into runs. Deleted runs need
 * two or more messages; a pinned deleted message, such as one with thread replies, keeps its
 * own row. A settled message folds alone, unless `settled` leaves it open. The two kinds never
 * share a run, and a new day starts a new run.
 */
export function timelineRows<T extends GroupingMessage>(
  rows: MessageRow<T>[],
  pinned: (message: T) => boolean = () => false,
  settled: (message: T) => boolean = (message) => !!message.settledAt,
): TimelineEntry<T>[] {
  const entries: TimelineEntry<T>[] = [];
  const foldOf = (message: T): RunKind | null => {
    if (message.deletedAt) return pinned(message) ? null : "deleted-run";
    return settled(message) ? "settled-run" : null;
  };
  for (let index = 0; index < rows.length;) {
    const row = rows[index++]!;
    const kind = foldOf(row.message);
    if (!kind) {
      const grouped = row.grouped && entries.at(-1)?.kind === "message";
      entries.push({ kind: "message", ...row, grouped });
      continue;
    }
    const run = [row];
    while (index < rows.length && !rows[index]!.newDay && foldOf(rows[index]!.message) === kind) {
      run.push(rows[index++]!);
    }
    if (kind === "deleted-run" && run.length === 1) {
      entries.push({ kind: "message", ...row });
      continue;
    }
    run[0] = { ...row, grouped: false };
    const authors = new Map<string, T>();
    for (const { message } of run) {
      const id = message.authorActorEntityId;
      const key = id ? `actor:${id}` : `name:${message.authorName}`;
      if (!authors.has(key)) authors.set(key, message);
    }
    entries.push({
      kind,
      id: row.message.id,
      newDay: row.newDay,
      rows: run,
      authors: [...authors.values()],
    });
  }
  return entries;
}
