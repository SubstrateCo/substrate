import type { ReactNode } from "react";

import { LabeledField } from "./labeled-field";
import { RecordDatePicker } from "@/components/records/properties/date-picker";
import { Button } from "@/components/ui/button";
import { formatShortDate, parseDateOnly } from "@/lib/format/date";
import { ChevronDown } from "lucide-react";

export function DateField({
  id,
  label,
  value,
  onChange,
  description,
  errors = [],
  onBlur,
}: {
  id?: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  description?: ReactNode;
  errors?: ({ message?: string } | undefined)[];
  onBlur?: () => void;
}) {
  return (
    <div className="min-w-0">
      <LabeledField
        id={id}
        label={label}
        description={description}
        invalid={errors.length > 0}
        errors={errors}
        renderControl={({ id: controlId, invalid, describedBy }) => (
          <RecordDatePicker
            value={value || null}
            onChange={(next) => {
              onChange(next ?? "");
              onBlur?.();
            }}
          >
            <Button
              id={controlId}
              type="button"
              variant="field"
              onBlur={onBlur}
              aria-invalid={invalid}
              aria-describedby={describedBy}
            >
              <span>
                {value ? formatShortDate(parseDateOnly(value) ?? value) : "Choose a date"}
              </span>
              <ChevronDown
                aria-hidden="true"
                data-icon="inline-end"
                className="text-muted-foreground"
              />
            </Button>
          </RecordDatePicker>
        )}
      />
    </div>
  );
}
