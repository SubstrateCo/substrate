import type { ReactNode } from "react";

import { RemoveRow, RowGroup } from "./form-fields";
import { Checkbox } from "@/components/ui/checkbox";
import { FieldError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  keepsSavedSecret,
  newValueRow,
  withRowKey,
  type McpValueRow,
} from "@/lib/agents/mcp/connection-draft";

const replaceAt = <T,>(items: readonly T[], index: number, value: T) =>
  items.map((item, at) => (at === index ? value : item));

function valuePlaceholder(row: McpValueRow, plain: string) {
  if (keepsSavedSecret(row)) return "Saved. Leave blank to keep.";
  return row.secret ? "Secret value" : plain;
}

/** Environment variables or request headers. Secret rows go to the desktop's vault. */
export function ValueRows({
  id,
  noun,
  title,
  description,
  addLabel,
  namePlaceholder,
  valuePlaceholder: plainPlaceholder,
  rows,
  errors,
  onChange,
}: {
  id: string;
  noun: string;
  title: string;
  description: ReactNode;
  addLabel: string;
  namePlaceholder: string;
  valuePlaceholder: string;
  rows: McpValueRow[];
  errors?: Record<number, string>;
  onChange: (rows: McpValueRow[]) => void;
}) {
  return (
    <RowGroup
      id={id}
      title={title}
      description={description}
      addLabel={addLabel}
      onAdd={() => onChange([...rows, newValueRow()])}
    >
      {rows.map((row, index) => {
        const error = errors?.[index];
        const rowId = `${id}-${row.id}`;
        const describedBy = error ? `${rowId}-error` : undefined;
        const set = (next: McpValueRow) => onChange(replaceAt(rows, index, next));
        const label = `${noun} ${index + 1}`;
        return (
          <li key={row.id} className="grid gap-1">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <Input
                aria-label={`${label} name`}
                aria-invalid={!!error}
                aria-describedby={describedBy}
                autoComplete="off"
                spellCheck={false}
                placeholder={namePlaceholder}
                maxLength={200}
                className="min-w-0 flex-1 basis-32"
                value={row.key}
                onChange={(event) => set(withRowKey(row, event.target.value))}
              />
              <Input
                aria-label={`${label} value`}
                aria-invalid={!!error}
                aria-describedby={describedBy}
                type={row.secret ? "password" : "text"}
                autoComplete={row.secret ? "new-password" : "off"}
                spellCheck={false}
                placeholder={valuePlaceholder(row, plainPlaceholder)}
                maxLength={row.secret ? 20000 : 10000}
                className="min-w-0 flex-2 basis-40"
                value={row.value}
                onChange={(event) => set({ ...row, value: event.target.value })}
              />
              <div className="flex shrink-0 items-center gap-1">
                <div className="flex items-center gap-2 px-1">
                  <Checkbox
                    id={`${rowId}-secret`}
                    checked={row.secret}
                    onCheckedChange={(checked) => set({ ...row, secret: checked === true })}
                  />
                  <Label htmlFor={`${rowId}-secret`} variant="caption">
                    Secret<span className="sr-only"> {label.toLowerCase()}</span>
                  </Label>
                </div>
                <RemoveRow
                  label={`Remove ${label.toLowerCase()}`}
                  onClick={() => onChange(rows.filter((_, at) => at !== index))}
                />
              </div>
            </div>
            <FieldError id={describedBy}>{error}</FieldError>
          </li>
        );
      })}
    </RowGroup>
  );
}
