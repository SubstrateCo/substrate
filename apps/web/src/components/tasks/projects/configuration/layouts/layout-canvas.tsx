import type { ProjectTaskConfiguration } from "@substrate/contracts/tasks/configuration";
import type { TaskLayout } from "@substrate/contracts/tasks/layouts";

import { useContext, useRef, type ReactNode } from "react";

import { UnavailableTaskFields } from "../unavailable-fields";
import { placeLayoutItem, updateLayoutSection } from "./layout-editing";
import { AddLayoutBlock, addLayoutBlock } from "./layout-picker";
import { LayoutBlockSettings, LayoutSectionSettings } from "./layout-settings";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { SheetLayoutGrid } from "@/components/layout/sheet-editor/layout-grid";
import { SheetEditorStage } from "@/components/layout/sheet-editor/sheet-editor-workspace";
import { Button } from "@/components/ui/button";
import { Plus, SlidersHorizontal } from "lucide-react";

export type LayoutSelection = {
  item?: string;
  section?: string;
  panel?: "library" | "inspector";
};

export function LayoutCanvas({
  layout,
  configuration,
  selection,
  onSelect,
  renderItem,
  onChange,
  children,
  toolbar,
  editing,
  narrow,
}: {
  layout: TaskLayout;
  configuration: ProjectTaskConfiguration;
  selection: LayoutSelection;
  onSelect: (selection: LayoutSelection) => void;
  renderItem: (id: string) => ReactNode;
  onChange: (layout: TaskLayout) => void;
  children: ReactNode;
  toolbar: ReactNode;
  editing: boolean;
  narrow: boolean;
}) {
  const canvas = useRef<HTMLDivElement>(null);
  const unavailable = useContext(UnavailableTaskFields);
  const selectedSection = layout.sections.find((section) =>
    section.items.includes(selection.item ?? ""),
  );
  const active =
    selectedSection ??
    layout.sections.find((section) => section.id === selection.section) ??
    layout.sections[0];
  const reveal = (id: string, section = false) => {
    requestAnimationFrame(() => {
      const nodes = canvas.current?.querySelectorAll<HTMLElement>(
        section ? "[data-task-layout-section]" : "[data-sheet-block]",
      );
      Array.from(nodes ?? [])
        .find((node) =>
          section ? node.dataset.taskLayoutSection === id : node.dataset.sheetBlock === id,
        )
        ?.scrollIntoView({ block: "nearest" });
    });
  };
  const addSection = () => {
    const id = crypto.randomUUID();
    onChange({
      ...layout,
      sections: [
        ...layout.sections,
        { id, name: "New section", columns: 1, collapsed: false, items: [] },
      ],
    });
    onSelect({ section: id });
    reveal(id, true);
  };
  const library = editing && (
    <AddLayoutBlock
      layout={layout}
      configuration={configuration}
      selectedId={selection.item}
      sectionId={active?.id}
      onSectionChange={(section) => onSelect({ section, panel: selection.panel })}
      onChange={onChange}
      onSelect={(item) => {
        onSelect({ item });
        reveal(item);
      }}
    />
  );
  const inspector =
    editing &&
    active &&
    (selectedSection && selection.item ? (
      <section
        aria-label="Block settings"
        data-testid="task-layout-block-settings"
        key={selection.item}
        className="motion-safe:transition-opacity motion-safe:duration-100 motion-safe:ease-out motion-safe:starting:opacity-60"
      >
        <LayoutBlockSettings
          item={selection.item}
          section={selectedSection}
          layout={layout}
          configuration={configuration}
          onChange={onChange}
          onClose={() => onSelect({ section: selectedSection.id })}
        />
      </section>
    ) : (
      <section aria-label="Section settings">
        <LayoutSectionSettings
          key={active.id}
          section={active}
          layout={layout}
          onChange={onChange}
        />
        <div className="mx-4 border-t pt-4 text-xs leading-relaxed text-muted-foreground">
          Select a block to adjust its width or position. Drag blocks to arrange them, or use the
          arrow keys to move and Shift + arrows to resize.
        </div>
      </section>
    ));
  return (
    <SheetEditorStage
      library={library}
      inspector={inspector}
      panel={selection.panel}
      onPanelChange={(panel) => onSelect({ ...selection, panel })}
      toolbar={toolbar}
      narrow={narrow}
    >
      {children}
      {editing && (
        <div ref={canvas} className="grid min-w-0 gap-6" data-testid="task-layout-canvas">
          {layout.sections.map((section) => (
            <section key={section.id} className="grid min-w-0 gap-3">
              <div className="flex items-center justify-between gap-2 border-b pb-1">
                <span className="truncate font-medium">{section.name || "Untitled section"}</span>
                <div className="flex items-center">
                  <IconAction
                    type="button"
                    label={`Add block to ${section.name}`}
                    onClick={() => {
                      onSelect({ section: section.id, panel: "library" });
                      requestAnimationFrame(() =>
                        canvas.current
                          ?.closest("[role=dialog]")
                          ?.querySelector<HTMLElement>('[aria-label="Search blocks"]')
                          ?.focus(),
                      );
                    }}
                  >
                    <Plus />
                  </IconAction>
                  <IconAction
                    type="button"
                    label={`Settings for section ${section.name}`}
                    aria-pressed={active?.id === section.id && !selectedSection}
                    onClick={() => onSelect({ section: section.id, panel: "inspector" })}
                  >
                    <SlidersHorizontal />
                  </IconAction>
                </div>
              </div>
              <SheetLayoutGrid
                section={section}
                editing
                renderItem={renderItem}
                selectedId={selection.item}
                onSelect={(item) => onSelect({ item, section: section.id })}
                onChange={(next) => onChange(updateLayoutSection(layout, section.id, next))}
                onInsert={(item, x, y) => {
                  if (unavailable.has(item) || layout.sections.some((s) => s.items.includes(item)))
                    return;
                  const next = addLayoutBlock(layout, section.id, item, configuration, x, y);
                  if (next === layout) return;
                  onChange(next);
                  onSelect({ item, section: section.id });
                }}
                onMoveToSection={(item, target) => {
                  if (target === section.id || !layout.sections.some((s) => s.id === target))
                    return;
                  onChange(placeLayoutItem(layout, item, target));
                  onSelect({ item, section: target });
                }}
              />
              {!section.items.length && (
                <p className="text-center text-xs text-muted-foreground">
                  Drag a block here or choose one from the library.
                </p>
              )}
            </section>
          ))}
          <div className="flex justify-center border-t pt-3">
            <Button type="button" variant="ghost" size="sm" onClick={addSection}>
              <Plus />
              Section
            </Button>
          </div>
        </div>
      )}
    </SheetEditorStage>
  );
}
