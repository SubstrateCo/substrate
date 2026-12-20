import type { TaskLayout, TaskLayoutSection } from "@substrate/contracts/tasks/layouts";

import {
  initialLayoutPlacements,
  reflowLayoutPlacements,
} from "@/components/tasks/layout-grid-model";

export const nativeLayoutItems = [
  { id: "status", name: "Status" },
  { id: "assignee", name: "Assignee" },
  { id: "dueDate", name: "Due date" },
  { id: "priority", name: "Priority" },
  { id: "labels", name: "Labels" },
  { id: "blockers", name: "Blockers" },
  { id: "description", name: "Description" },
  { id: "subtasks", name: "Subtasks" },
  { id: "links", name: "Linked records" },
  { id: "attachments", name: "Attachments" },
  { id: "sourceAttachments", name: "Source attachments" },
  { id: "discussion", name: "Discussion" },
  { id: "context", name: "Context" },
];

/** The target index is measured before removing the item from its old position. */
export function placeLayoutItem(
  layout: TaskLayout,
  item: string,
  sectionId: string,
  index: number,
): TaskLayout {
  const target = layout.sections.find((section) => section.id === sectionId);
  if (!target) return layout;
  const previousIndex = target.items.indexOf(item);
  const source = layout.sections.find((section) => section.items.includes(item));
  const movedPlacement =
    source && source.id !== target.id ? initialLayoutPlacements(source)[item] : undefined;
  const insertion = Math.max(0, index - (previousIndex !== -1 && previousIndex < index ? 1 : 0));
  return {
    ...layout,
    sections: layout.sections.map((section) => {
      const items = section.items.filter((candidate) => candidate !== item);
      if (section.id === sectionId) items.splice(insertion, 0, item);
      const next = cleanSectionPlacements({ ...section, items });
      if (section.id !== sectionId || !movedPlacement) return next;
      const placements = initialLayoutPlacements(section);
      const y = Math.max(
        0,
        ...Object.values(placements).map((placement) => placement.y + placement.h),
      );
      return {
        ...next,
        placements: reflowLayoutPlacements(items, {
          ...placements,
          [item]: { ...movedPlacement, x: 0, y },
        }),
      };
    }),
  };
}

export function reorderLayoutSection(
  layout: TaskLayout,
  sectionId: string,
  index: number,
): TaskLayout {
  const section = layout.sections.find((candidate) => candidate.id === sectionId);
  if (!section) return layout;
  const sections = layout.sections.filter((candidate) => candidate.id !== sectionId);
  sections.splice(Math.max(0, index), 0, section);
  return { ...layout, sections };
}

export function updateLayoutSection(
  layout: TaskLayout,
  sectionId: string,
  patch: Partial<TaskLayoutSection>,
): TaskLayout {
  return {
    ...layout,
    sections: layout.sections.map((section) =>
      section.id === sectionId ? cleanSectionPlacements({ ...section, ...patch }) : section,
    ),
  };
}

export function cleanSectionPlacements(section: TaskLayoutSection): TaskLayoutSection {
  if (!section.placements) return section;
  return {
    ...section,
    placements: Object.fromEntries(
      Object.entries(section.placements).filter(([id]) => section.items.includes(id)),
    ),
  };
}

export function removeLayoutItem(layout: TaskLayout, item: string): TaskLayout {
  return {
    ...layout,
    sections: layout.sections.map((section) =>
      cleanSectionPlacements({ ...section, items: section.items.filter((id) => id !== item) }),
    ),
  };
}

export type LayoutHistory = { past: TaskLayout[]; present: TaskLayout; future: TaskLayout[] };

export function recordLayoutEdit(history: LayoutHistory, next: TaskLayout): LayoutHistory {
  if (JSON.stringify(history.present) === JSON.stringify(next)) return history;
  return { past: [...history.past.slice(-49), history.present], present: next, future: [] };
}

export function undoLayoutEdit(history: LayoutHistory): LayoutHistory {
  const previous = history.past.at(-1);
  if (!previous) return history;
  return {
    past: history.past.slice(0, -1),
    present: previous,
    future: [history.present, ...history.future],
  };
}

export function redoLayoutEdit(history: LayoutHistory): LayoutHistory {
  const next = history.future.at(0);
  if (!next) return history;
  return {
    past: [...history.past, history.present],
    present: next,
    future: history.future.slice(1),
  };
}
