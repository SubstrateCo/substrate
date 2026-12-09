import { useState, type ComponentProps, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { useRecordPanel } from "./record-panel-context";
import { RecordSection, type SectionDisclosure } from "@/components/layout/record-section";
import { Button } from "@/components/ui/button";
import type { PanelSectionId } from "@/lib/records/panel-sections";

/**
 * A record panel section that follows the person's panel choices. It folds and remembers that per
 * panel type, leaves the panel when hidden, and leaves it while `empty`, moving `add` to the
 * panel's add bar. `overlay` (dialogs) stays mounted in every state.
 *
 * Outside a record panel it is a plain section; `collapsible` folds it there for this visit only.
 */
export function PanelSection({
  id,
  empty = false,
  add,
  tools,
  overlay,
  collapsible = false,
  ...section
}: {
  id: PanelSectionId;
  empty?: boolean;
  add?: ReactNode;
  /** Icon tools that stay in reach while the section is empty, beside the panel's settings. */
  tools?: ReactNode;
  overlay?: ReactNode;
  collapsible?: boolean;
} & Omit<ComponentProps<typeof RecordSection>, "collapsible">) {
  const panel = useRecordPanel();
  const [open, setOpen] = useState(true);
  const state = panel?.state(id) ?? "open";
  const offered = !!panel && state !== "hidden" && empty;
  let disclosure: SectionDisclosure | undefined;
  if (panel)
    disclosure = {
      open: state === "open",
      onOpenChange: (next) => panel.setState(id, next ? "open" : "collapsed"),
    };
  else if (collapsible) disclosure = { open, onOpenChange: setOpen };
  // Each part keeps its slot, so a dialog in `overlay` stays mounted while the section fills or
  // empties under it.
  return (
    <>
      {state !== "hidden" && (!panel || !empty) && (
        <RecordSection {...section} collapsible={disclosure} />
      )}
      {offered && add && panel.addBar && createPortal(add, panel.addBar)}
      {offered && tools && panel.toolBar && createPortal(tools, panel.toolBar)}
      {overlay}
    </>
  );
}

/** The add action of an empty section, shown in the panel's add bar. */
export function PanelAddAction({
  label,
  icon,
  ...button
}: { label: string; icon: ReactNode } & Omit<
  ComponentProps<typeof Button>,
  "variant" | "size" | "children"
>) {
  return (
    <Button type="button" variant="ghost" size="xs" {...button}>
      {icon}
      {label}
    </Button>
  );
}
