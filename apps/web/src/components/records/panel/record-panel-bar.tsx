import { useId } from "react";

import { useRecordPanel } from "./record-panel-context";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { defaultSectionState, panelNouns, panelSections } from "@/lib/records/panel-sections";
import { RotateCcw, SlidersHorizontal } from "lucide-react";

/**
 * The row under a record's properties: add actions of the sections that are empty, and the
 * control that chooses which sections the panel shows.
 */
export function RecordPanelBar() {
  const panel = useRecordPanel();
  if (!panel) return null;
  return (
    <div className="flex min-h-7 items-start gap-2">
      <div
        ref={panel.setAddBar}
        role="group"
        aria-label={`Add to ${panelNouns[panel.type]}`}
        className="-ml-2 flex min-w-0 flex-1 flex-wrap items-center gap-1"
      />
      <div className="flex items-center gap-0.5">
        <div ref={panel.setToolBar} className="contents" />
        <CustomizePanel />
      </div>
    </div>
  );
}

function CustomizePanel() {
  const panel = useRecordPanel();
  const id = useId();
  if (!panel) return null;
  const { type } = panel;
  return (
    <Popover>
      <ActionTooltip label="Customize panel">
        <PopoverTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label="Customize panel" className="ml-auto">
            <SlidersHorizontal aria-hidden="true" />
          </Button>
        </PopoverTrigger>
      </ActionTooltip>
      <PopoverContent align="end" className="w-64">
        <div className="grid gap-4">
          <FieldSet>
            <FieldLegend variant="label">Show on every {panelNouns[type]}</FieldLegend>
            <div className="grid gap-2">
              {panelSections[type].map((section) => (
                <Field key={section.id} orientation="horizontal">
                  <Checkbox
                    id={`${id}-${section.id}`}
                    checked={panel.state(section.id) !== "hidden"}
                    onCheckedChange={(checked) =>
                      panel.setState(
                        section.id,
                        checked === true ? defaultSectionState(section.id) : "hidden",
                      )
                    }
                  />
                  <FieldLabel htmlFor={`${id}-${section.id}`}>{section.label}</FieldLabel>
                </Field>
              ))}
            </div>
          </FieldSet>
          <Button variant="outline" size="sm" className="justify-self-start" onClick={panel.reset}>
            <RotateCcw aria-hidden="true" />
            Reset to default
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
