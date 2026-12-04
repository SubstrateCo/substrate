import { useState } from "react";

import type { RoutineDraft, RoutineErrors, RoutineField } from "./routine-draft";
import {
  dateInZone,
  durationExpiration,
  endOfMonthDate,
  expirationThroughDate,
} from "./routine-ending";
import { DateField } from "@/components/forms/date-field";
import { SelectField } from "@/components/forms/select-field";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { formatZonedDateTime } from "@/lib/format/date";

type Ending = "never" | "duration" | "date" | "runs" | "both";
const endings = [
  { value: "never", label: "Never" },
  { value: "duration", label: "After a duration" },
  { value: "date", label: "On a date" },
  { value: "runs", label: "After a run count" },
  { value: "both", label: "On a date or after a run count" },
] as const;

function initialEnding(draft: RoutineDraft): Ending {
  if (draft.expiresAt && draft.maxRuns) return "both";
  if (draft.expiresAt) return "date";
  if (draft.maxRuns) return "runs";
  return "never";
}

export function RoutineEndingFields({
  draft,
  errors,
  pending,
  fieldId,
  onChange,
}: {
  draft: RoutineDraft;
  errors: RoutineErrors;
  pending: boolean;
  fieldId: (field: RoutineField) => string;
  onChange: (changes: Partial<RoutineDraft>) => void;
}) {
  const [ending, setEnding] = useState<Ending>(() => initialEnding(draft));
  const date =
    draft.expiresAt && Number.isFinite(Date.parse(draft.expiresAt))
      ? dateInZone(Date.parse(draft.expiresAt) - 1, draft.timezone)
      : "";
  const hasDate = ending === "date" || ending === "both";
  const hasRuns = ending === "runs" || ending === "both";
  const validDuration =
    Number.isInteger(draft.expiresInDays) &&
    draft.expiresInDays != null &&
    draft.expiresInDays > 0 &&
    draft.expiresInDays <= 365_000;
  const expiresAt =
    ending === "duration" && validDuration && draft.expiresInDays
      ? durationExpiration(draft.expiresInDays)
      : draft.expiresAt;
  const preview =
    expiresAt && Number.isFinite(Date.parse(expiresAt))
      ? `No new runs from ${formatZonedDateTime(expiresAt, draft.timezone)} (${draft.timezone}).`
      : undefined;
  return (
    <div className="grid min-w-0 gap-4">
      <SelectField
        label="Ends"
        value={ending}
        options={[...endings]}
        disabled={pending}
        onChange={(value: Ending) => {
          setEnding(value);
          onChange({
            expiresAt: value === "date" || value === "both" ? draft.expiresAt || "" : null,
            expiresInDays: value === "duration" ? 2 : null,
            maxRuns: value === "runs" || value === "both" ? (draft.maxRuns ?? 5) : null,
          });
        }}
      />
      {ending === "duration" && (
        <Field data-invalid={!!errors.expiresInDays}>
          <FieldLabel htmlFor={fieldId("expiresInDays")}>Number of days</FieldLabel>
          <Input
            id={fieldId("expiresInDays")}
            type="number"
            min={1}
            max={365_000}
            step={1}
            disabled={pending}
            value={Number.isFinite(draft.expiresInDays) ? (draft.expiresInDays ?? "") : ""}
            aria-invalid={!!errors.expiresInDays}
            aria-describedby={`${fieldId("expiresInDays")}-hint`}
            onChange={(event) => onChange({ expiresInDays: event.target.valueAsNumber })}
          />
          {errors.expiresInDays ? (
            <FieldError
              id={`${fieldId("expiresInDays")}-hint`}
              errors={[{ message: errors.expiresInDays }]}
            />
          ) : (
            <FieldDescription id={`${fieldId("expiresInDays")}-hint`}>
              From when you save. Each day is 24 hours. {preview}
            </FieldDescription>
          )}
        </Field>
      )}
      {hasDate && (
        <div className="grid min-w-0 gap-2">
          <DateField
            id={fieldId("expiresAt")}
            label="Last day"
            value={date}
            onChange={(value) =>
              onChange({ expiresAt: value ? expirationThroughDate(value, draft.timezone) : "" })
            }
            description={preview}
            errors={errors.expiresAt ? [{ message: errors.expiresAt }] : []}
          />
          <div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={pending}
              onClick={() =>
                onChange({
                  expiresAt: expirationThroughDate(endOfMonthDate(draft.timezone), draft.timezone),
                })
              }
            >
              End of this month
            </Button>
          </div>
        </div>
      )}
      {hasRuns && (
        <Field data-invalid={!!errors.maxRuns}>
          <FieldLabel htmlFor={fieldId("maxRuns")}>Maximum runs</FieldLabel>
          <Input
            id={fieldId("maxRuns")}
            type="number"
            min={1}
            max={2_147_483_647}
            step={1}
            disabled={pending}
            value={Number.isFinite(draft.maxRuns) ? (draft.maxRuns ?? "") : ""}
            aria-invalid={!!errors.maxRuns}
            aria-describedby={`${fieldId("maxRuns")}-hint`}
            onChange={(event) => onChange({ maxRuns: event.target.valueAsNumber })}
          />
          {errors.maxRuns ? (
            <FieldError id={`${fieldId("maxRuns")}-hint`} errors={[{ message: errors.maxRuns }]} />
          ) : (
            <FieldDescription id={`${fieldId("maxRuns")}-hint`}>
              Total runs started, including failed runs. Pausing and edits do not reset the count.
              {ending === "both" && " The first limit reached ends the routine."}
            </FieldDescription>
          )}
        </Field>
      )}
    </div>
  );
}
