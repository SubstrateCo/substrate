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
  const limit = ending === "duration" ? "expiresInDays" : "maxRuns";
  const value = draft[limit];
  const error = errors[limit];
  const id = fieldId(limit);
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
      ? `No new prompts from ${formatZonedDateTime(expiresAt, draft.timezone)} (${draft.timezone}). Queued work can finish.`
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
      {(ending === "duration" || ending === "runs" || ending === "both") && (
        <Field key={limit} data-invalid={!!error}>
          <FieldLabel htmlFor={id}>
            {ending === "duration" ? "Number of days" : "Maximum runs"}
          </FieldLabel>
          <Input
            id={id}
            type="number"
            min={1}
            max={ending === "duration" ? 365_000 : 2_147_483_647}
            step={1}
            disabled={pending}
            value={Number.isFinite(value) ? (value ?? "") : ""}
            aria-invalid={!!error}
            aria-describedby={`${id}-hint`}
            onChange={(event) => onChange({ [limit]: event.target.valueAsNumber })}
          />
          {error ? (
            <FieldError id={`${id}-hint`} errors={[{ message: error }]} />
          ) : (
            <FieldDescription id={`${id}-hint`}>
              {ending === "duration"
                ? `From when you save. Each day is 24 hours. ${preview ?? ""}`
                : "Total runs started, including failed runs. Pausing and edits do not reset the count."}
              {ending === "both" && " The first limit reached ends the routine."}
            </FieldDescription>
          )}
        </Field>
      )}
    </div>
  );
}
