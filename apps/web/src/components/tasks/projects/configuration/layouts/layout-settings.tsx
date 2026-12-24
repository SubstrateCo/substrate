import type { ProjectTaskConfiguration } from "@substrate/contracts/tasks/configuration";
import type { TaskLayout, TaskLayoutSection } from "@substrate/contracts/tasks/layouts";

import { useContext, useState } from "react";

import { UnavailableTaskFields } from "../unavailable-fields";
import {
  nativeLayoutItems,
  placeLayoutItem,
  removeLayoutItem,
  reorderLayoutSection,
  updateLayoutSection,
} from "./layout-editing";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { OptionSelect } from "@/components/forms/option-select";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ArrowDown, ArrowUp, X } from "lucide-react";

export function LayoutSectionSettings({
  section,
  layout,
  onChange,
}: {
  section: TaskLayoutSection;
  layout: TaskLayout;
  onChange: (layout: TaskLayout) => void;
}) {
  const [confirm, setConfirm] = useState(false);
  const index = layout.sections.findIndex((candidate) => candidate.id === section.id);
  return (
    <div className="grid gap-3">
      <div className="grid gap-2">
        <Label htmlFor={`section-name-${section.id}`}>Section name</Label>
        <Input
          id={`section-name-${section.id}`}
          value={section.name}
          maxLength={200}
          onChange={(event) =>
            onChange(updateLayoutSection(layout, section.id, { name: event.target.value }))
          }
        />
      </div>
      <OptionSelect
        value={String(section.columns)}
        options={[
          { value: "1", label: "One column" },
          { value: "2", label: "Two columns" },
        ]}
        onChange={(columns) => {
          onChange(
            updateLayoutSection(layout, section.id, {
              columns: columns === "2" ? 2 : 1,
              placements: undefined,
            }),
          );
        }}
        trigger={{ "aria-label": `Columns for ${section.name}`, width: "fill" }}
      />
      <Button
        type="button"
        variant="outline"
        size="sm"
        aria-pressed={section.collapsed}
        onClick={() =>
          onChange(updateLayoutSection(layout, section.id, { collapsed: !section.collapsed }))
        }
      >
        {section.collapsed ? "Starts collapsed" : "Starts expanded"}
      </Button>
      <div className="flex items-center gap-2">
        {layout.sections.length > 1 && (
          <>
            <IconAction
              type="button"
              label={`Move section ${section.name} up`}
              disabled={index === 0}
              onClick={() => onChange(reorderLayoutSection(layout, section.id, index - 1))}
            >
              <ArrowUp aria-hidden="true" />
            </IconAction>
            <IconAction
              type="button"
              label={`Move section ${section.name} down`}
              disabled={index === layout.sections.length - 1}
              onClick={() => onChange(reorderLayoutSection(layout, section.id, index + 1))}
            >
              <ArrowDown aria-hidden="true" />
            </IconAction>
          </>
        )}
        <Button
          type="button"
          variant="destructive-ghost"
          size="sm"
          onClick={() => setConfirm(true)}
        >
          Remove section
        </Button>
      </div>
      {confirm && (
        <ConfirmDialog
          title={`Remove “${section.name}”?`}
          description="Its blocks move to Other fields and sections on the task sheet. You can place them again with Add block. No task data is deleted."
          destructive
          confirmLabel="Remove section"
          onClose={() => setConfirm(false)}
          onConfirm={() => {
            onChange({
              ...layout,
              sections: layout.sections.filter((candidate) => candidate.id !== section.id),
            });
            setConfirm(false);
          }}
        />
      )}
    </div>
  );
}

export function LayoutBlockSettings({
  item,
  section,
  layout,
  configuration,
  onChange,
  onClose,
}: {
  item: string;
  section: TaskLayoutSection;
  layout: TaskLayout;
  configuration: ProjectTaskConfiguration;
  onChange: (layout: TaskLayout) => void;
  onClose: () => void;
}) {
  const name = useContext(UnavailableTaskFields).has(item)
    ? "Unavailable field"
    : (configuration.fields.find((field) => field.id === item)?.name ??
      nativeLayoutItems.find((block) => block.id === item)?.name ??
      "Unavailable field");
  return (
    <div className="flex flex-wrap items-center gap-2" aria-label={`Settings for ${name}`}>
      <span className="min-w-0 flex-1 text-sm font-medium wrap-anywhere">{name}</span>
      {layout.sections.length > 1 && (
        <OptionSelect
          value={section.id}
          options={layout.sections.map((candidate) => ({
            value: candidate.id,
            label: candidate.name,
          }))}
          onChange={(id) => {
            const target = layout.sections.find((candidate) => candidate.id === id);
            if (target && target.id !== section.id)
              onChange(placeLayoutItem(layout, item, target.id, target.items.length));
          }}
          trigger={{ "aria-label": `Section for ${name}`, size: "sm" }}
        />
      )}
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={() => {
          onChange(removeLayoutItem(layout, item));
          onClose();
        }}
      >
        Move to Other fields and sections
      </Button>
      <IconAction type="button" label="Close block settings" onClick={onClose}>
        <X aria-hidden="true" />
      </IconAction>
    </div>
  );
}
