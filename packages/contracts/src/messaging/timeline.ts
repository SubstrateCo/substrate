import type { MessageRow } from "./message-layout";

/** What the timeline reads of a message to group and fold it. */
export type TimelineMessage = {
  id: string;
  authorActorEntityId: string | null;
  authorName: string;
  authorType: "human" | "agent";
  createdAt: string | Date;
  deletedAt?: string | Date | null;
  settledAt?: string | Date | null;
};

const groupWindow = 5 * 60_000;

const time = (value: string | Date) => new Date(value).getTime();

/** Whether two times fall on the same day of the device's calendar. */
function sameDay(a: string | Date, b: string | Date) {
  return new Date(a).toDateString() === new Date(b).toDateString();
}

function sameAuthor(a: TimelineMessage, b: TimelineMessage) {
  if (a.authorActorEntityId || b.authorActorEntityId)
    return a.authorActorEntityId === b.authorActorEntityId;
  return a.authorName === b.authorName;
}

export function messageRows<T extends TimelineMessage>(messages: readonly T[]): MessageRow<T>[] {
  return messages.map((message, index) => {
    if (index === 0) return { message, newDay: true, grouped: false };
    const previous = messages[index - 1]!;
    const newDay = !sameDay(previous.createdAt, message.createdAt);
    const gap = time(message.createdAt) - time(previous.createdAt);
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

// One settled message folds on its own; deleted messages fold only in pairs or more.
const minimumRun: Record<RunKind, number> = { "deleted-run": 2, "settled-run": 1 };

/**
 * Folds adjacent deleted messages, and adjacent settled messages, into runs. Deleted runs need
 * two or more messages; a pinned deleted message, such as one with thread replies, keeps its
 * own row. A settled message folds alone, unless `settled` leaves it open. The two kinds never
 * share a run, and a new day starts a new run.
 */
export function timelineRows<T extends TimelineMessage>(
  messages: readonly T[],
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
      for (const { message } of run)
        if (!authors.some((author) => sameAuthor(author, message))) authors.push(message);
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

/** "Maya", "Maya and Sam", or "Maya, Sam, and 2 others". */
export function listNames(names: readonly string[]) {
  const [first, second, ...rest] = names;
  if (!second) return first;
  if (rest.length === 0) return `${first} and ${second}`;
  return `${first}, ${second}, and ${rest.length} ${rest.length === 1 ? "other" : "others"}`;
}

/** A run's title: how many threads it settled, or how many messages it deleted. */
export function runTitle(entry: { kind: "deleted-run" | "settled-run"; rows: readonly unknown[] }) {
  const count = entry.rows.length;
  if (entry.kind === "deleted-run") return `${count} deleted messages`;
  return count === 1 ? "1 settled thread" : `${count} settled threads`;
}

/** Who settled the threads of a run, each named once. */
export function settledByNames(rows: readonly { message: { settledByName?: string | null } }[]) {
  return listNames([
    ...new Set(
      rows.flatMap(({ message }) => (message.settledByName ? [message.settledByName] : [])),
    ),
  ]);
}

/** The open runs after one opens or closes. */
export function toggledRuns(openRuns: ReadonlySet<string>, id: string, open: boolean) {
  const next = new Set(openRuns);
  if (open) next.add(id);
  else next.delete(id);
  return next;
}
