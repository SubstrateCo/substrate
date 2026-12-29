import type { ProjectTaskConfiguration } from "@substrate/contracts/tasks/configuration";
import type { TaskLayout } from "@substrate/contracts/tasks/layouts";

import { useContext, useState } from "react";

import { UnavailableTaskFields } from "../unavailable-fields";
import { nativeLayoutItems, placeLayoutItem, updateLayoutSection } from "./layout-editing";
import { OptionSelect } from "@/components/forms/option-select";
import { GroupTitle } from "@/components/layout/settings/settings-card";
import { sheetBlockType } from "@/components/layout/sheet-editor/layout-grid";
import {
  changeLayoutPlacement,
  initialLayoutPlacements,
} from "@/components/layout/sheet-editor/layout-grid-model";
import { fieldTypeLabel } from "@/components/objects/field-types";
import { orderedTaskFields } from "@/components/tasks/configured/field-order";
import { Button } from "@/components/ui/button";
import { Heading } from "@/components/ui/heading";
import { Input } from "@/components/ui/input";
import {
  Circle,
  UserRound,
  CalendarDays,
  Signal,
  Tags,
  Ban,
  TextAlignStart,
  ListChecks,
  Link2,
  Paperclip,
  Files,
  MessageSquare,
  MessagesSquare,
  Hash,
  Check,
  Plus,
  SquareCheck,
  Type,
  Users,
  Search,
} from "lucide-react";

const blockIcons = new Map([
  ["status", Circle],
  ["assignee", UserRound],
  ["dueDate", CalendarDays],
  ["priority", Signal],
  ["labels", Tags],
  ["blockers", Ban],
  ["description", TextAlignStart],
  ["subtasks", ListChecks],
  ["links", Link2],
  ["attachments", Paperclip],
  ["sourceAttachments", Files],
  ["discussion", MessageSquare],
  ["context", MessagesSquare],
]);
const fieldIcons = {
  number: Hash,
  boolean: SquareCheck,
  text: Type,
  relation: Link2,
  people: Users,
  lookup: Search,
};

// oxlint-disable-next-line react/only-export-components -- The canvas shares the library's insertion logic for native drops.
export function addLayoutBlock(
  layout: TaskLayout,
  sectionId: string | undefined,
  itemId: string,
  configuration: ProjectTaskConfiguration,
  x?: number,
  y?: number,
): TaskLayout {
  const field = configuration.fields.find((candidate) => candidate.id === itemId);
  if (!field && !nativeLayoutItems.some((item) => item.id === itemId)) return layout;
  if (layout.sections.some((section) => section.items.includes(itemId))) return layout;

  const section = layout.sections.find((candidate) => candidate.id === sectionId) ??
    layout.sections.at(0) ?? {
      id: crypto.randomUUID(),
      name: "Details",
      columns: 1 as const,
      collapsed: false,
      items: [],
    };
  const next = placeLayoutItem(
    layout.sections.length ? layout : { ...layout, sections: [section] },
    itemId,
    section.id,
  );
  const narrative =
    field?.type === "text" || ["description", "discussion", "context"].includes(itemId);
  if (!narrative && x === undefined && y === undefined) return next;

  const target = next.sections.find((candidate) => candidate.id === section.id)!;
  const placement = changeLayoutPlacement(target, itemId, {
    x: x ?? 0,
    y: y ?? Math.max(0, ...Object.values(initialLayoutPlacements(section)).map((p) => p.y + p.h)),
    w: narrative ? 12 : 12 / section.columns,
    h: 1,
  });
  return updateLayoutSection(next, section.id, placement);
}

export function AddLayoutBlock({
  layout,
  configuration,
  sectionId,
  selectedId,
  onSectionChange,
  onChange,
  onSelect,
}: {
  layout: TaskLayout;
  configuration: ProjectTaskConfiguration;
  sectionId?: string;
  selectedId?: string;
  onSectionChange: (id: string) => void;
  onChange: (layout: TaskLayout) => void;
  onSelect: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const unavailable = useContext(UnavailableTaskFields);
  const target =
    layout.sections.find((section) => section.id === sectionId) ?? layout.sections.at(0);
  const placed = new Set(layout.sections.flatMap((section) => section.items));
  const search = query.trim().toLowerCase();
  const blocks = [
    ...nativeLayoutItems.map((item) => ({
      ...item,
      type: "",
      icon: blockIcons.get(item.id) ?? Type,
    })),
    ...orderedTaskFields(configuration.fields.filter((field) => !unavailable.has(field.id))).map(
      (field) => ({
        id: field.id,
        name: field.name,
        type: fieldTypeLabel(field),
        icon: fieldIcons[field.type],
      }),
    ),
  ].filter(
    (block) =>
      !unavailable.has(block.id) && `${block.name} ${block.type}`.toLowerCase().includes(search),
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="grid gap-3 border-b p-4">
        <GroupTitle title="Block library" />
        <Input
          type="search"
          placeholder="Search blocks…"
          aria-label="Search blocks"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        {layout.sections.length > 1 && (
          <OptionSelect
            value={target?.id}
            options={layout.sections.map((section) => ({ value: section.id, label: section.name }))}
            onChange={onSectionChange}
            trigger={{ "aria-label": "Add block to section", width: "fill" }}
          />
        )}
      </div>
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-2 py-4">
        {!blocks.length && (
          <p className="px-2 text-sm text-muted-foreground">No matching blocks.</p>
        )}
        {[false, true].map((isPlaced) => {
          const items = blocks.filter((block) => placed.has(block.id) === isPlaced);
          if (!items.length) return null;
          const title = isPlaced ? "Placed" : "Available";
          return (
            <section key={title} aria-label={title}>
              <div className="mb-1 flex items-center justify-between px-2 text-xs text-muted-foreground">
                <Heading level={3} variant="label">
                  {title}
                </Heading>
                <span>{items.length}</span>
              </div>
              {items.map(({ id, name, type, icon: Icon }) => {
                return (
                  <Button
                    key={id}
                    type="button"
                    variant="row"
                    size="row"
                    draggable={!isPlaced}
                    aria-pressed={isPlaced ? selectedId === id : undefined}
                    onDragStart={(event) => {
                      if (isPlaced) return;
                      event.dataTransfer.setData(sheetBlockType, id);
                      event.dataTransfer.effectAllowed = "copy";
                    }}
                    onClick={() => {
                      if (!isPlaced)
                        onChange(addLayoutBlock(layout, target?.id, id, configuration));
                      onSelect(id);
                    }}
                  >
                    <Icon aria-hidden="true" className="text-muted-foreground" />
                    <span className="min-w-0 flex-1 wrap-anywhere">
                      {name}
                      {type && <span className="block text-xs text-muted-foreground">{type}</span>}
                    </span>
                    {isPlaced ? (
                      <>
                        <span className="sr-only">Placed</span>
                        {selectedId === id && <Check aria-hidden="true" />}
                      </>
                    ) : (
                      <Plus aria-hidden="true" className="text-muted-foreground" />
                    )}
                  </Button>
                );
              })}
            </section>
          );
        })}
      </div>
    </div>
  );
}
