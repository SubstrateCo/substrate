export type FileSelection = { ids: ReadonlySet<string>; anchor?: string };

export function selectFile(
  current: FileSelection,
  order: readonly string[],
  id: string,
  range: boolean,
): FileSelection {
  const start = current.anchor ? order.indexOf(current.anchor) : -1;
  const end = order.indexOf(id);
  if (range && start >= 0 && end >= 0) {
    return {
      ids: new Set(order.slice(Math.min(start, end), Math.max(start, end) + 1)),
      anchor: current.anchor,
    };
  }
  const ids = new Set(current.ids);
  if (ids.has(id)) ids.delete(id);
  else ids.add(id);
  return { ids, anchor: ids.has(id) ? id : undefined };
}
