import {
  compareSidebarOrder,
  placeInSidebarOrder,
  type RecordSidebar,
  type RecordSidebarAction,
} from "@substrate/contracts/record-sidebar";

export type RecordSidebarGroup = { id: string | null; name: string; itemIds: string[] };

/** Only the workspace list can supply visible records. Preferences may outlive access. */
export function recordSidebarGroups(
  ids: string[],
  sidebar: RecordSidebar = { sections: [], items: [] },
  pending: RecordSidebarAction[] = [],
) {
  const ungrouped: RecordSidebarGroup = { id: null, name: "Ungrouped", itemIds: [] };
  const groups = new Map<string | null, RecordSidebarGroup>();
  for (const section of sidebar.sections) groups.set(section.id, { ...section, itemIds: [] });
  groups.set(null, ungrouped);
  const placements = new Map(sidebar.items.map((item) => [item.id, item]));
  let rows = ids.map((id) => placements.get(id) ?? { id, sectionId: null, sidebarSortKey: null });

  // Replay queued moves over each confirmed response so a slow write cannot undo a later drag.
  const ordered = [...groups.values()];
  for (const action of pending) {
    if (action.action === "reorder") {
      const positions = new Map(action.sectionIds.map((id, index) => [id, index]));
      const rank = (group: RecordSidebarGroup) =>
        group.id === null ? Infinity : (positions.get(group.id) ?? positions.size);
      ordered.sort((a, b) => rank(a) - rank(b));
    }
    if (action.action !== "place") continue;
    const { entityId, sectionId, afterEntityId } = action;
    if (!groups.has(sectionId) || !rows.some((row) => row.id === entityId)) continue;
    const target = rows.filter((row) => row.sectionId === sectionId).sort(compareSidebarOrder);
    const keys = placeInSidebarOrder(target, entityId, afterEntityId);
    if (!keys) continue;
    rows = rows.map((row) => {
      const sidebarSortKey = keys.get(row.id);
      return sidebarSortKey ? { ...row, sectionId, sidebarSortKey } : row;
    });
  }
  for (const row of rows.sort(compareSidebarOrder)) {
    (groups.get(row.sectionId) ?? ungrouped).itemIds.push(row.id);
  }
  return ordered;
}
