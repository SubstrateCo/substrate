import { useState } from "react";

import type { FilterClause, TextFilterField } from "../types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function TextEditor({
  field,
  clause,
  onChange,
  onDone,
}: {
  field: TextFilterField;
  clause?: FilterClause;
  onChange: (clause: FilterClause | undefined) => void;
  onDone: () => void;
}) {
  const [value, setValue] = useState(clause?.values[0] ?? "");
  return (
    <form
      className="grid gap-3 p-3"
      onSubmit={(event) => {
        event.preventDefault();
        onChange(
          value
            ? { operator: clause?.operator ?? field.operators?.[0] ?? "contains", values: [value] }
            : undefined,
        );
        onDone();
      }}
    >
      <Label htmlFor={`${field.id}-text`}>{field.label}</Label>
      <Input
        id={`${field.id}-text`}
        autoFocus
        value={value}
        maxLength={200}
        onChange={(event) => setValue(event.target.value)}
      />
      <div className="flex justify-end gap-2">
        <Button type="button" size="sm" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" size="sm">
          Apply filter
        </Button>
      </div>
    </form>
  );
}
