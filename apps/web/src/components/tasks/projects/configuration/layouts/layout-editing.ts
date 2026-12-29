import type { TaskLayout, TaskLayoutSection } from "@substrate/contracts/tasks/layouts";

import {
  initialLayoutPlacements,
  reflowLayoutPlacements,
} from "@/components/layout/sheet-editor/layout-grid-model";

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

export function placeLayoutItem(layout: TaskLayout, item: string, sectionId: string): TaskLayout {
  const target = layout.sections.find((section) => section.id === sectionId);
  if (!target) return layout;
  const source = layout.sections.find((section) => section.items.includes(item));
  const movedPlacement =
    source && source.id !== target.id ? initialLayoutPlacements(source)[item] : undefined;
  return {
    ...layout,
    sections: layout.sections.map((section) => {
      const items = section.items.filter((candidate) => candidate !== item);
      if (section.id === sectionId) items.push(item);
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
  const items = new Set(section.items);
  return {
    ...section,
    placements: Object.fromEntries(
      Object.entries(section.placements).filter(([id]) => items.has(id)),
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
