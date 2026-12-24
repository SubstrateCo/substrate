import { taskLayoutItemValues, type TaskLayout } from "@substrate/contracts/tasks/layouts";

import { ValidationError } from "../../errors";

function layoutItem(fieldId: string) {
  return fieldId === "assigneeActorEntityId" ? "assignee" : fieldId;
}

export function hasNativeLayoutItem(fieldId: string) {
  return taskLayoutItemValues.some((item) => item === layoutItem(fieldId));
}

export function activeTaskLayouts(layouts: TaskLayout[], retired: string[]) {
  if (!retired.length) return layouts;
  const hidden = new Set(retired.map(layoutItem));
  return layouts.map((layout) => ({
    ...layout,
    sections: layout.sections.map((section) => ({
      ...section,
      items: section.items.filter((item) => !hidden.has(item)),
      ...(section.placements && {
        placements: Object.fromEntries(
          Object.entries(section.placements).filter(([item]) => !hidden.has(item)),
        ),
      }),
    })),
  }));
}

/** Preserve hidden items only in surviving sections. Never copy them to a new layout. */
export function storedTaskLayouts(
  layouts: TaskLayout[],
  previous: TaskLayout[],
  retired: string[],
) {
  if (!retired.length) return layouts;
  const hidden = new Set(retired.map(layoutItem));
  const result = structuredClone(layouts);
  for (const layout of result) {
    const original = previous.find((item) => item.id === layout.id);
    for (const section of layout.sections) {
      if (section.items.some((item) => hidden.has(item)))
        throw new ValidationError("Restore retired fields before adding them to layouts.");
      const saved = original?.sections.find((item) => item.id === section.id);
      if (!saved) continue;
      for (const [index, item] of saved.items.entries()) {
        if (!hidden.has(item)) continue;
        section.items.splice(index, 0, item);
        const placement = saved.placements?.[item];
        if (placement) (section.placements ??= {})[item] = placement;
      }
    }
    if (layout.sections.flatMap((section) => section.items).length > 100)
      throw new ValidationError("Invalid layout size.");
  }
  return result;
}
