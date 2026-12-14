import { historyPageSize } from "./new-messages";

/**
 * A fixed page of history. The window holds fixed pages, oldest first, and joins the live latest
 * page when the newest fixed row is on it. An empty window shows only the latest page.
 */
export type HistoryCursor =
  | { aroundMessageId: string }
  | { beforeMessageId: string }
  | { startAfterMessageId: string };

/** The most pages a window keeps. Loading past it drops pages from the far end. */
export const maxHistoryPages = 8;

type Row = { id: string; editedAt?: string | null; deletedAt?: string | null };
type Page<T> = T[] | undefined;

// Pages refresh independently. Deletion is final, and edit times are UTC ISO strings.
function newer(row: Row, current: Row) {
  if (current.deletedAt) return false;
  return !!row.deletedAt || (row.editedAt ?? "") > (current.editedAt ?? "");
}

/** Seed the fixed page with the live page's IDs, retaining newer cached revisions. */
export function seedHistoryPage<T extends Row>(latest: T[], cached: Page<T>) {
  if (!cached?.length) return latest;
  const byId = new Map(cached.map((row) => [row.id, row]));
  return latest.map((row) => {
    const fixed = byId.get(row.id);
    return fixed && newer(fixed, row) ? fixed : row;
  });
}

/**
 * Joins the loaded fixed pages and, when they reach it, the latest page. `live` means the newest
 * message is shown, so new messages appear at the end.
 */
export function joinHistory<T extends Row>(pages: readonly Page<T>[], latest: Page<T>) {
  if (!pages.length) return { rows: latest, live: true };
  const positions = new Map<string, number>();
  const rows: T[] = [];
  function include(row: T, append: boolean) {
    const index = positions.get(row.id);
    if (index !== undefined) {
      if (newer(row, rows[index]!)) rows[index] = row;
    } else if (append) {
      positions.set(row.id, rows.length);
      rows.push(row);
    }
  }

  let loaded = false;
  for (const page of pages) {
    if (!page) continue;
    loaded = true;
    for (const row of page) include(row, true);
  }
  if (!loaded) return { rows: undefined, live: false };
  const last = rows.at(-1);
  if (!last) return latest ? { rows: latest, live: true } : { rows, live: false };
  let live = false;
  for (const row of latest ?? []) {
    if (row.id === last.id) live = true;
    include(row, live);
  }
  return { rows, live };
}

/** Whether messages older than the first page exist. A full page may be the last one. */
export function hasOlder(first: HistoryCursor | undefined, rows: readonly Row[]) {
  if (first && "startAfterMessageId" in first) return true;
  return rows.length === historyPageSize;
}

/**
 * Adds the page before `firstRows`, the rows of the first page. From the latest page, it also
 * fixes the latest page as a page that ends at its newest message, so the window stays joined
 * while new messages arrive.
 */
export function withOlder(pages: HistoryCursor[], firstRows: readonly Row[]): HistoryCursor[] {
  const oldest = firstRows.at(0);
  if (!oldest) return pages;
  const older = { beforeMessageId: oldest.id };
  if (!pages.length) return [older, { aroundMessageId: firstRows.at(-1)!.id }];
  return [older, ...pages].slice(0, maxHistoryPages);
}

/** Adds the page after `newest`, the newest shown message. */
export function withNewer(pages: HistoryCursor[], newest: Row | undefined): HistoryCursor[] {
  if (!newest) return pages;
  return [...pages, { startAfterMessageId: newest.id }].slice(-maxHistoryPages);
}
