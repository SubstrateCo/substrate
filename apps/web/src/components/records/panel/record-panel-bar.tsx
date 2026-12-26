import { useId, useState, type ReactNode } from "react";

import { useRecordPanel } from "./record-panel-context";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { ButtonContent } from "@/components/feedback/actions/button-content";
import { useFocusAfterRender } from "@/components/feedback/dialogs/use-focus-after-render";
import { usePageSheet } from "@/components/layout/sheet/page-sheet-context";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useMinWidth } from "@/hooks/media/use-media-query";
import { defaultSectionState, panelNouns, panelSections } from "@/lib/records/panel-sections";
import { Ellipsis, Plus, RotateCcw, SlidersHorizontal } from "lucide-react";

/**
 * The row under a record's properties: add actions of the sections that are empty, and the
 * control that chooses which sections the panel shows.
 */
export function RecordPanelBar({ children }: { children?: ReactNode }) {
  const panel = useRecordPanel();
  if (!panel) return null;
  if (panel.type === "task" || panel.type === "contact" || panel.type === "company")
    return <PanelActions>{children}</PanelActions>;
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

function PanelActions({ children }: { children?: ReactNode }) {
  const panel = useRecordPanel()!;
  const [open, setOpen] = useState(false);
  const trigger = panel.menuTrigger;
  const focusAfterRender = useFocusAfterRender();
  const mobile = !useMinWidth("sm");
  const sheet = usePageSheet();
  const mobileTask = mobile && panel.type === "task";
  const addLabel = `Add to ${panelNouns[panel.type]}`;
  const label = mobileTask ? "Task actions" : addLabel;
  return (
    <div className="flex items-center gap-0.5">
      <div ref={panel.setDiscussionBar} className="contents" />
      <Popover
        open={open}
        onOpenChange={(next) => {
          if (next === open) return;
          setOpen(next);
          if (next)
            focusAfterRender(() =>
              panel.addBar?.querySelector<HTMLElement>("button:not(:disabled), a"),
            );
        }}
      >
        <ActionTooltip label={label}>
          <PopoverTrigger asChild>
            <Button
              ref={trigger}
              variant="ghost"
              size={mobile ? "icon-sm" : "sm"}
              aria-label={label}
            >
              {mobileTask ? <Ellipsis aria-hidden="true" /> : <Plus aria-hidden="true" />}
              {!mobile && addLabel}
            </Button>
          </PopoverTrigger>
        </ActionTooltip>
        <PopoverContent
          // File pickers and nested dialogs own state in these portaled actions.
          forceMount
          variant="menu"
          align="end"
          aria-label={label}
          onOpenAutoFocus={(event) => event.preventDefault()}
          onEscapeKeyDown={(event) => {
            if (!open) {
              event.preventDefault();
              sheet?.onClose();
            } else {
              focusAfterRender(() => trigger.current);
            }
          }}
          onClick={(event) => {
            if (!(event.target instanceof Element)) return;
            if (event.target.closest('[data-slot="panel-options"]')) return;
            if (!event.target.closest("button:not(:disabled), a")) return;
            setOpen(false);
          }}
        >
          <div className="group/add-menu flex flex-col gap-1">
            <div
              ref={panel.setAddBar}
              role="group"
              aria-label={addLabel}
              className="grid gap-1 empty:hidden [&>*]:w-full [&>*]:justify-start"
            />
            <p className="p-2 text-xs text-muted-foreground group-has-[a]/add-menu:hidden group-has-[button]/add-menu:hidden">
              Add items from their section, or show more sections in Customize panel.
            </p>
            {mobile && (
              <>
                {children && (
                  <div className="grid gap-1 border-t pt-1 [&_button]:w-full [&_button]:justify-start">
                    {children}
                  </div>
                )}
                <div data-slot="panel-options" className="grid gap-1 border-t pt-1">
                  <div ref={panel.setToolBar} className="contents" />
                  <CustomizePanel labelled />
                </div>
              </>
            )}
          </div>
        </PopoverContent>
      </Popover>
      {!mobile && (
        <>
          <div ref={panel.setToolBar} className="contents" />
          <CustomizePanel />
          {children}
        </>
      )}
    </div>
  );
}

function CustomizePanel({ labelled = false }: { labelled?: boolean }) {
  const panel = useRecordPanel();
  const id = useId();
  if (!panel) return null;
  const { type } = panel;
  return (
    <Popover>
      <div className={labelled ? "grid min-w-0 grid-cols-1" : "ml-auto flex shrink-0"}>
        <ActionTooltip label="Customize panel">
          <PopoverTrigger asChild>
            <Button variant="ghost" size={labelled ? "sm" : "icon-sm"} aria-label="Customize panel">
              {labelled ? (
                <ButtonContent>
                  <SlidersHorizontal aria-hidden="true" />
                  Customize panel
                </ButtonContent>
              ) : (
                <SlidersHorizontal aria-hidden="true" />
              )}
            </Button>
          </PopoverTrigger>
        </ActionTooltip>
      </div>
      <PopoverContent align="end">
        <div className="grid gap-4">
          <FieldSet>
            <FieldLegend>Show on every {panelNouns[type]}</FieldLegend>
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
          <div className="flex justify-self-start">
            <Button variant="outline" size="sm" onClick={panel.reset}>
              <RotateCcw aria-hidden="true" />
              Reset to default
            </Button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
