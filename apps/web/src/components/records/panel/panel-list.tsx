import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";

const collapsedCount = 5;

export function PanelList<T>({
  rows,
  expanded,
  onExpandedChange,
  children,
  more,
}: {
  rows: T[];
  expanded: boolean;
  onExpandedChange?: (expanded: boolean) => void;
  children: (rows: T[]) => ReactNode;
  more?: ReactNode;
}) {
  const hidden = rows.length - collapsedCount;
  const collapsed = !!onExpandedChange && !expanded && hidden > 0;
  return (
    <>
      {children(collapsed ? rows.slice(0, collapsedCount) : rows)}
      {onExpandedChange && hidden > 0 && (
        <div className="mt-1 -ml-2 flex justify-self-start">
          <Button
            type="button"
            size="xs"
            variant="disclosure"
            aria-expanded={expanded}
            onClick={() => onExpandedChange(!expanded)}
          >
            {expanded ? "Show less" : `Show ${hidden} more`}
          </Button>
        </div>
      )}
      {!collapsed && more}
    </>
  );
}
