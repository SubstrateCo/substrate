import { canTitleRows, type TableColumn } from "@substrate/contracts/tables/input";

import { OptionSelect } from "@/components/forms/option-select";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Columns3 } from "lucide-react";

export function TableColumnsMenu({
  columns,
  primaryColumnId,
  visible,
  editable,
  pending,
  onPrimaryColumnChange,
  onVisibleChange,
  onEditColumn,
}: {
  columns: TableColumn[];
  primaryColumnId: string | null;
  visible: string[];
  editable: boolean;
  pending: boolean;
  onPrimaryColumnChange: (id: string | null) => void;
  onVisibleChange: (ids: string[]) => void;
  onEditColumn: (column: TableColumn) => void;
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm">
          <Columns3 aria-hidden="true" />
          Columns
        </Button>
      </PopoverTrigger>
      <PopoverContent>
        <div className="grid max-h-80 gap-3 overflow-y-auto">
          {editable && (
            <div className="grid gap-2">
              <Label htmlFor="primary-column">Row title</Label>
              <OptionSelect
                trigger={{ id: "primary-column" }}
                value={primaryColumnId ?? ""}
                disabled={pending}
                onChange={(next) => onPrimaryColumnChange(next || null)}
                options={[
                  { value: "", label: "No title" },
                  ...columns.filter(canTitleRows).map((column) => ({
                    value: column.id,
                    label: column.name,
                  })),
                ]}
              />
              <p className="text-sm text-muted-foreground">
                Rows are named by this column in links, search and row details.
              </p>
            </div>
          )}
          {columns.length === 0 && <p className="text-sm text-muted-foreground">No columns yet.</p>}
          {columns.map((column) => (
            <div key={column.id} className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <Label>
                  <Checkbox
                    checked={visible.includes(column.id)}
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
              {editable && (
                <Button size="sm" variant="ghost" onClick={() => onEditColumn(column)}>
                  Edit
                </Button>
              )}
            </div>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
