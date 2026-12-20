import type { ProjectTaskConfiguration } from "@substrate/contracts/tasks/configuration";
import type { TaskLayout, TaskLayoutSection } from "@substrate/contracts/tasks/layouts";

import { useState, type ReactNode } from "react";

import { cleanSectionPlacements, placeLayoutItem, updateLayoutSection } from "./layout-editing";
import { AddLayoutBlock } from "./layout-picker";
import { LayoutBlockSettings, LayoutSectionSettings } from "./layout-settings";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { RecordSection } from "@/components/layout/record-section";
import { TaskLayoutGrid } from "@/components/tasks/layout-grid";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Plus, SlidersHorizontal } from "lucide-react";

export function LayoutCanvas({
  layout,
  configuration,
  editing,
  renderItem,
  onChange,
}: {
  layout: TaskLayout;
  configuration: ProjectTaskConfiguration;
  editing: boolean;
  renderItem: (id: string) => ReactNode;
  onChange: (layout: TaskLayout) => void;
}) {
  const [selectedId, setSelectedId] = useState<string>();
  const [activeSection, setActiveSection] = useState(layout.sections.at(0)?.id);
  const selectedSection = layout.sections.find((section) =>
    section.items.includes(selectedId ?? ""),
  );
  const addSection = () => {
    const id = crypto.randomUUID();
    onChange({
      ...layout,
      sections: [
        ...layout.sections,
        { id, name: "New section", columns: 1, collapsed: false, items: [] },
      ],
    });
    setActiveSection(id);
    setSelectedId(undefined);
  };
  return (
    <div className="grid min-w-0 gap-6" data-testid="task-layout-canvas">
      {editing && (
        <div className="flex flex-wrap items-center gap-2" aria-label="Layout tools">
          <AddLayoutBlock
            layout={layout}
            configuration={configuration}
            sectionId={selectedSection?.id ?? activeSection}
            onChange={onChange}
            onSelect={(id) => setSelectedId(id)}
          />
          <Button type="button" variant="ghost" size="sm" onClick={addSection}>
            <Plus aria-hidden="true" />
            Section
          </Button>
        </div>
      )}
      {editing && selectedId && selectedSection && (
        <section
          aria-label="Block settings"
          className="rounded-lg bg-inset p-3"
          data-testid="task-layout-block-settings"
        >
          <LayoutBlockSettings
            item={selectedId}
            section={selectedSection}
            layout={layout}
            configuration={configuration}
            onChange={onChange}
            onClose={() => setSelectedId(undefined)}
          />
        </section>
      )}
      {layout.sections.map((section) => (
        <CanvasSection
          key={section.id}
          section={section}
          editing={editing}
          renderItem={renderItem}
          selectedId={selectedId}
          onSelect={(id) => {
            setSelectedId(id);
            setActiveSection(section.id);
          }}
          onChange={(next) =>
            onChange(updateLayoutSection(layout, section.id, cleanSectionPlacements(next)))
          }
          onMoveToSection={(id, targetSectionId) => {
            if (!editing || !configuration.canEdit) return;
            const target = layout.sections.find((candidate) => candidate.id === targetSectionId);
            if (!target || target.id === section.id || !section.items.includes(id)) return;
            onChange(placeLayoutItem(layout, id, target.id, target.items.length));
            setSelectedId(id);
            setActiveSection(target.id);
          }}
          actions={
            editing && (
              <Popover>
                <PopoverTrigger asChild>
                  <IconAction type="button" label={`Settings for section ${section.name}`}>
                    <SlidersHorizontal aria-hidden="true" />
                  </IconAction>
                </PopoverTrigger>
                <PopoverContent align="end" width="wide" variant="menu">
                  <div className="p-3">
                    <LayoutSectionSettings section={section} layout={layout} onChange={onChange} />
                  </div>
                </PopoverContent>
              </Popover>
            )
          }
        />
      ))}
    </div>
  );
}

function CanvasSection({
  section,
  editing,
  selectedId,
  renderItem,
  onSelect,
  onChange,
  onMoveToSection,
  actions,
}: {
  section: TaskLayoutSection;
  editing: boolean;
  selectedId?: string;
  renderItem: (id: string) => ReactNode;
  onSelect: (id: string) => void;
  onChange: (section: TaskLayoutSection) => void;
  onMoveToSection: (id: string, targetSectionId: string) => void;
  actions: ReactNode;
}) {
  const [open, setOpen] = useState(!section.collapsed);
  const [collapsed, setCollapsed] = useState(section.collapsed);
  if (collapsed !== section.collapsed) {
    setCollapsed(section.collapsed);
    setOpen(!section.collapsed);
  }
  return (
    <div className="group/layout-section min-w-0">
      <RecordSection
        title={
          editing ? (
            <span className="text-sm font-medium text-foreground">{section.name}</span>
          ) : (
            section.name
          )
        }
        actions={
          editing ? (
            <div className="opacity-0 group-focus-within/layout-section:opacity-100 group-hover/layout-section:opacity-100 any-pointer-coarse:opacity-100">
              {actions}
            </div>
          ) : (
            actions
          )
        }
        collapsible={editing ? undefined : { open, onOpenChange: setOpen }}
      >
        <TaskLayoutGrid
          section={section}
          renderItem={renderItem}
          editing={editing}
          selectedId={selectedId}
          onSelect={onSelect}
          onChange={onChange}
          onMoveToSection={editing ? onMoveToSection : undefined}
        />
        {!section.items.length && editing && (
          <p className="py-4 text-sm text-muted-foreground">Add a block to this section.</p>
        )}
      </RecordSection>
    </div>
  );
}
