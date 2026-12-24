import type { ProjectTaskConfiguration } from "@substrate/contracts/tasks/configuration";
import type { TaskLayout } from "@substrate/contracts/tasks/layouts";

import { useContext, useState } from "react";

import { UnavailableTaskFields } from "../unavailable-fields";
import { nativeLayoutItems, placeLayoutItem } from "./layout-editing";
import { OptionSelect } from "@/components/forms/option-select";
import { fieldTypeLabel } from "@/components/objects/field-types";
import { orderedTaskFields } from "@/components/tasks/configured/field-order";
import {
  changeLayoutPlacement,
  initialLayoutPlacements,
} from "@/components/tasks/layout-grid-model";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Check, Plus } from "lucide-react";

export function AddLayoutBlock({
  layout,
  configuration,
  sectionId,
  onChange,
  onSelect,
}: {
  layout: TaskLayout;
  configuration: ProjectTaskConfiguration;
  sectionId?: string;
  onChange: (layout: TaskLayout) => void;
  onSelect: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const unavailable = useContext(UnavailableTaskFields);
  const fields = configuration.fields.filter((field) => !unavailable.has(field.id));
  const [destination, setDestination] = useState(sectionId);
  const target =
    layout.sections.find((section) => section.id === destination) ??
    layout.sections.find((section) => section.id === sectionId) ??
    layout.sections.at(0);
  const placed = new Set(layout.sections.flatMap((section) => section.items));
  const add = (id: string, narrative = false) => {
    let next = layout;
    let section = target;
    if (!section) {
      section = {
        id: crypto.randomUUID(),
        name: "Details",
        columns: 1,
        collapsed: false,
        items: [],
      };
      next = { ...layout, sections: [section] };
    }
    next = placeLayoutItem(next, id, section.id, section.items.length);
    if (narrative) {
      const target = next.sections.find((candidate) => candidate.id === section.id)!;
      const placements = initialLayoutPlacements(section);
      const y = Math.max(
        0,
        ...Object.values(placements).map((placement) => placement.y + placement.h),
      );
      next = {
        ...next,
        sections: next.sections.map((candidate) =>
          candidate.id === target.id
            ? changeLayoutPlacement(candidate, id, { x: 0, y, w: 12, h: 1 })
            : candidate,
        ),
      };
    }
    onChange(next);
    onSelect(id);
    setOpen(false);
  };
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setDestination(sectionId);
      }}
    >
      <PopoverTrigger asChild>
        <Button type="button" size="sm">
          <Plus aria-hidden="true" />
          Add block
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" width="wide" variant="reference">
        <Command aria-label="Add a task layout block">
          <div className="p-2">
            <CommandInput placeholder="Search blocks…" aria-label="Search blocks" />
          </div>
          {layout.sections.length > 1 && (
            <div className="px-2 pb-2">
              <OptionSelect
                value={target?.id}
                options={layout.sections.map((section) => ({
                  value: section.id,
                  label: section.name,
                }))}
                onChange={setDestination}
                trigger={{ "aria-label": "Add block to section", width: "fill" }}
              />
            </div>
          )}
          <CommandList>
            <CommandEmpty>No matching blocks.</CommandEmpty>
            <CommandGroup heading="Task blocks">
              {nativeLayoutItems
                .filter((item) => !unavailable.has(item.id))
                .map((item) => (
                  <CommandItem
                    key={item.id}
                    value={item.name}
                    disabled={placed.has(item.id)}
                    onSelect={() =>
                      add(item.id, ["description", "discussion", "context"].includes(item.id))
                    }
                  >
                    {placed.has(item.id) ? (
                      <Check aria-hidden="true" />
                    ) : (
                      <Plus aria-hidden="true" />
                    )}
                    {item.name}
                    {placed.has(item.id) && <span className="sr-only">Placed</span>}
                  </CommandItem>
                ))}
            </CommandGroup>
            {fields.length > 0 && (
              <CommandGroup heading="Custom fields">
                {orderedTaskFields(fields).map((field) => (
                  <CommandItem
                    key={field.id}
                    value={`${field.name} ${fieldTypeLabel(field)}`}
                    disabled={placed.has(field.id)}
                    onSelect={() => add(field.id, field.type === "text")}
                  >
                    {placed.has(field.id) ? (
                      <Check aria-hidden="true" />
                    ) : (
                      <Plus aria-hidden="true" />
                    )}
                    <span className="flex-1">{field.name}</span>
                    <span className="text-xs text-muted-foreground">{fieldTypeLabel(field)}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
