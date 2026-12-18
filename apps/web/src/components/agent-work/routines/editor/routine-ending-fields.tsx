import { useState } from "react";

import type { RoutineDraft, RoutineErrors, RoutineField } from "./routine-draft";
import {
  dateInZone,
  durationExpiration,
  endOfMonthDate,
  expirationThroughDate,
} from "./routine-ending";
import { DateField } from "@/components/forms/date-field";
import { LabeledField } from "@/components/forms/labeled-field";
import { SelectField } from "@/components/forms/select-field";
import { Button } from "@/components/ui/button";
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
  const isDuration = ending === "duration";
  const limit = isDuration ? "expiresInDays" : "maxRuns";
  const value = draft[limit];
  const validDuration =
    draft.expiresInDays != null &&
    Number.isInteger(draft.expiresInDays) &&
    draft.expiresInDays > 0 &&
    draft.expiresInDays <= 365_000;
  const expiresAt =
    isDuration && validDuration && draft.expiresInDays
      ? durationExpiration(draft.expiresInDays)
      : draft.expiresAt;
  const preview =
    expiresAt && Number.isFinite(Date.parse(expiresAt))
      ? `No new prompts from ${formatZonedDateTime(expiresAt, draft.timezone)} (${draft.timezone}). Queued work can finish.`
      : undefined;
  const runsDescription =
    ending === "both"
      ? "Total runs started, including failed runs. Pausing and edits do not reset the count. The first limit reached ends the routine."
      : "Total runs started, including failed runs. Pausing and edits do not reset the count.";
  return (
    <div className="grid min-w-0 gap-4">
      <SelectField
        label="Ends"
        value={ending}
        options={[...endings]}
        disabled={pending}
        onChange={(next: Ending) => {
          setEnding(next);
          onChange({
            expiresAt: next === "date" || next === "both" ? draft.expiresAt || "" : null,
            expiresInDays: next === "duration" ? 2 : null,
            maxRuns: next === "runs" || next === "both" ? (draft.maxRuns ?? 5) : null,
          });
        }}
      />
      {(ending === "date" || ending === "both") && (
        <div className="grid min-w-0 gap-2">
          <DateField
            id={fieldId("expiresAt")}
            label="Last day"
            value={date}
            onChange={(next) =>
              onChange({ expiresAt: next ? expirationThroughDate(next, draft.timezone) : "" })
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
      {ending !== "never" && ending !== "date" && (
        <LabeledField
          key={limit}
          id={fieldId(limit)}
          label={isDuration ? "Number of days" : "Maximum runs"}
          invalid={Boolean(errors[limit])}
          errorMessage={errors[limit]}
          description={
            isDuration
              ? `From when you save. Each day is 24 hours. ${preview ?? ""}`
              : runsDescription
          }
          renderControl={({ id, invalid, describedBy }) => (
            <Input
              id={id}
              type="number"
              min={1}
              max={isDuration ? 365_000 : 2_147_483_647}
              step={1}
              disabled={pending}
              value={Number.isFinite(value) ? (value ?? "") : ""}
              aria-invalid={invalid || undefined}
              aria-describedby={describedBy}
              onChange={(event) => onChange({ [limit]: event.target.valueAsNumber })}
            />
          )}
        />
      )}
    </div>
  );
}
