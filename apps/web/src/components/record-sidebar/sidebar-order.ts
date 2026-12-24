import type { DropTarget } from "./sidebar-drag";

/** Resolve insertion against the complete order, never the filtered search results. */
export function sidebarDropAfter(
  itemIds: string[],
  itemId: string,
  row: NonNullable<DropTarget["row"]>,
): string | null | undefined {
  if (row.itemId === itemId || !itemIds.includes(row.itemId)) return undefined;
  const others = itemIds.filter((id) => id !== itemId);
  const at = others.indexOf(row.itemId) + (row.edge === "after" ? 1 : 0);
  const after = at ? others[at - 1]! : null;
  const current = itemIds.indexOf(itemId);
  if (current !== -1 && (current ? itemIds[current - 1] : null) === after) return undefined;
  return after;
}

export function moveSidebarGroup(ids: string[], id: string, beforeId: string | null): string[] {
  if (!ids.includes(id) || id === beforeId) return ids;
  const others = ids.filter((value) => value !== id);
  const at = beforeId === null ? others.length : others.indexOf(beforeId);
  if (at < 0) return ids;
  others.splice(at, 0, id);
  return others;
}
