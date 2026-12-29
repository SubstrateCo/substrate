import { canTitleRows, type TableColumn } from "@substrate/contracts/tables/input";

import type { TableDetail } from "./types";
import type { columnLayout } from "./view-query";
import type { AppColumnMeta } from "@/components/data-table/table";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { OptionSelect } from "@/components/forms/option-select";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ArrowDown, ArrowUp, Columns3, Pencil } from "lucide-react";

type Widths = Record<string, AppColumnMeta["width"]>;

export function ColumnControls({
  layout,
  onVisibleChange,
  widths,
  onWidthsChange,
  management,
}: {
  layout: ReturnType<typeof columnLayout>;
  onVisibleChange: (visible: string[]) => void;
  widths: Widths;
  onWidthsChange: (widths: Widths) => void;
  management?: {
    table: TableDetail["table"];
    pending: boolean;
    onPrimaryChange: (id: string | null) => void;
    onEdit: (column: TableColumn) => void;
  };
}) {
  const { ordered, positions, visible } = layout;
  const moveColumn = (index: number, direction: number) => {
    const target = index + direction;
    if (target < 0 || target >= visible.length) return;
    const next = [...visible];
    [next[index], next[target]] = [next[target]!, next[index]!];
    onVisibleChange(next);
  };
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm">
          <Columns3 aria-hidden="true" />
          Columns
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" width="wide" collisionPadding={16}>
        <div className="grid max-h-96 gap-3 overflow-y-auto">
          {management && (
            <div className="grid gap-2">
              <Label htmlFor="primary-column">Row title</Label>
              <OptionSelect
                trigger={{ id: "primary-column" }}
                value={management.table.primaryColumnId ?? ""}
                disabled={management.pending}
                onChange={(next) => management.onPrimaryChange(next || null)}
                options={[
                  { value: "", label: "No title" },
                  ...management.table.columns
                    .filter(canTitleRows)
                    .map((col) => ({ value: col.id, label: col.name })),
                ]}
              />
              <p className="text-sm text-muted-foreground">
                Rows are named by this column in links, search and row details.
              </p>
            </div>
          )}
          {ordered.length === 0 && <p className="text-sm text-muted-foreground">No columns yet.</p>}
          {ordered.map((column) => {
            const index = positions.get(column.id);
            return (
              <div key={column.id} className="flex min-w-0 items-center gap-2">
                <div className="flex min-w-0 flex-1 items-center justify-between gap-1">
                  <div className="min-w-0">
                    <Label>
                      <Checkbox
                        checked={index !== undefined}
                        disabled={visible.length === 1 && index === 0}
                        onCheckedChange={(checked) =>
                          onVisibleChange(
                            checked
                              ? [...visible, column.id]
                              : visible.filter((id) => id !== column.id),
                          )
                        }
                      />
                      <span className="truncate">{column.name}</span>
                    </Label>
                  </div>
                  <div className="flex items-center gap-0.5">
                    {index !== undefined && (
                      <>
                        <IconAction
                          size="icon-xs"
                          label={`Move ${column.name} left`}
                          disabled={index === 0}
                          onClick={() => moveColumn(index, -1)}
                        >
                          <ArrowUp aria-hidden="true" />
                        </IconAction>
                        <IconAction
                          size="icon-xs"
                          label={`Move ${column.name} right`}
                          disabled={index === visible.length - 1}
                          onClick={() => moveColumn(index, 1)}
                        >
                          <ArrowDown aria-hidden="true" />
                        </IconAction>
                      </>
                    )}
                    {management && (
                      <IconAction
                        size="icon-xs"
                        label={`Edit ${column.name}`}
                        onClick={() => management.onEdit(column)}
                      >
                        <Pencil aria-hidden="true" />
                      </IconAction>
                    )}
                  </div>
                </div>
                {index !== undefined && (
                  <OptionSelect
                    trigger={{ "aria-label": `${column.name} width` }}
                    value={widths[column.id] ?? "w-44"}
                    onChange={(value) => onWidthsChange({ ...widths, [column.id]: value })}
                    options={[
                      { value: "w-28", label: "Narrow" },
                      { value: "w-44", label: "Medium" },
                      { value: "w-56", label: "Wide" },
                    ]}
                  />
                )}
              </div>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}
