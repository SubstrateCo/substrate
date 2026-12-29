import type { TaskLayout, TaskLayoutSection } from "@substrate/contracts/tasks/layouts";

import { useState, type ReactNode } from "react";

import { RecordSection } from "@/components/layout/record-section";
import { SheetLayoutGrid } from "@/components/layout/sheet-editor/layout-grid";

/** Render known controls once, retaining omitted controls in an accessible fallback. */
export function TaskConfiguredLayout({
  layout,
  items,
}: {
  layout: TaskLayout;
  items: Record<string, ReactNode>;
}) {
  const placed = new Set<string>();
  const sections = layout.sections.map((section) => ({
    ...section,
    items: section.items.filter((id) => {
      if (!(id in items) || placed.has(id)) return false;
      placed.add(id);
      return true;
    }),
  }));
  const remaining = Object.keys(items).filter((id) => !placed.has(id));
  return (
    <>
      {sections.map((section) => (
        <TaskLayoutGroup key={section.id} section={section} items={items} />
      ))}
      {remaining.length > 0 && (
        <RecordSection title="Other fields and sections">
          <div className="grid min-w-0 gap-8">
            {remaining.map((id) => (
              <div key={id} className="min-w-0 empty:hidden">
                {items[id]}
              </div>
            ))}
          </div>
        </RecordSection>
      )}
    </>
  );
}

function TaskLayoutGroup({
  section,
  items,
}: {
  section: TaskLayoutSection;
  items: Record<string, ReactNode>;
}) {
  const [open, setOpen] = useState(!section.collapsed);
  const [collapsed, setCollapsed] = useState(section.collapsed);
  if (collapsed !== section.collapsed) {
    setCollapsed(section.collapsed);
    setOpen(!section.collapsed);
  }
  if (!section.items.length) return null;
  return (
    <RecordSection title={section.name} collapsible={{ open, onOpenChange: setOpen }}>
      <SheetLayoutGrid section={section} renderItem={(id) => items[id]} />
    </RecordSection>
  );
}
