import type { InterfaceNode } from "@substrate/contracts/interfaces";

import { useMemo, useState } from "react";

import { InterfaceNodeView } from "./interface-node-view";
import { InterfaceRendererContext, type InterfaceSelection } from "./renderer-context";
import { Button } from "@/components/ui/button";
import { X } from "lucide-react";

export function InterfaceRenderer({ root }: { root: InterfaceNode }) {
  const [selected, setSelected] = useState<InterfaceSelection | null>(null);
  const [filters, setFilters] = useState<Record<string, string>>({});

  const contextValue = useMemo(
    () => ({
      selected,
      select: setSelected,
      filters,
      setFilter: (filterKey: string, value: string) =>
        setFilters((previous) => ({ ...previous, [filterKey]: value })),
    }),
    [selected, filters],
  );

  return (
    <InterfaceRendererContext.Provider value={contextValue}>
      <div className="@container flex min-w-0 flex-col gap-3 wrap-anywhere">
        <InterfaceNodeView node={root} path={root.id ?? "root"} depth={0} />
        {selected && (
          <div
            role="status"
            aria-live="polite"
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-inset px-3 py-2 text-sm"
          >
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <span className="font-medium text-foreground">{selected.label}</span>
              {selected.detail && <span className="text-muted-foreground">{selected.detail}</span>}
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label="Clear selection"
              onClick={() => setSelected(null)}
            >
              <X aria-hidden="true" />
            </Button>
          </div>
        )}
      </div>
    </InterfaceRendererContext.Provider>
  );
}
