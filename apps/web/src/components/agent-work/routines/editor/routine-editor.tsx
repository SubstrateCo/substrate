import { routineLimits } from "@substrate/contracts/agent-work";

import { useForm, useSelector } from "@tanstack/react-form";

import { useId, useRef, useState } from "react";

import { SourceWarning, TextField } from "../../work-ui";
import {
  describeSchedule,
  parseSchedule,
  scheduleCron,
  timeOptions,
  timeZones,
  weekdayNames,
  type Frequency,
  type Schedule,
} from "../schedule";
import {
  fieldOrder,
  routineDraftSchema,
  routineErrors,
  type RoutineDraft,
  type RoutineField,
} from "./routine-draft";
import { RoutineEndingFields } from "./routine-ending-fields";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { LabeledField } from "@/components/forms/labeled-field";
import { SegmentedControl } from "@/components/forms/segmented-control";
import { SelectField } from "@/components/forms/select-field";
import { Button } from "@/components/ui/button";
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  ComboboxSearch,
  ComboboxTrigger,
  type ComboboxOption,
} from "@/components/ui/combobox";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Switch } from "@/components/ui/switch";
import { formatTimeZone } from "@/lib/format/date";

const frequencies = [
  { value: "daily", label: "Every day" },
  { value: "weekdays", label: "Weekdays" },
  { value: "weekly", label: "Weekly" },
  { value: "custom", label: "Custom" },
] as const satisfies readonly { value: Frequency; label: string }[];

const weekdays = weekdayNames.map((day, index) => ({ value: String(index), label: day }));

function TimeZonePicker({
  id,
  value,
  invalid,
  describedBy,
  disabled,
  onChange,
}: {
  id: string;
  value: string;
  invalid?: boolean;
  describedBy?: string;
  disabled?: boolean;
  onChange: (zone: string) => void;
}) {
  const zones = timeZones(value).map((zone): ComboboxOption => ({
    value: zone,
    label: formatTimeZone(zone),
  }));
  const current = zones.find((zone) => zone.value === value) ?? null;
  return (
    <Combobox
      items={zones}
      value={current}
      onValueChange={(next) => next && onChange(next.value)}
      isItemEqualToValue={(item, chosen) => item.value === chosen.value}
      filter={(zone, query) => {
        const text = query.trim().toLowerCase();
        return zone.label.toLowerCase().includes(text) || zone.value.toLowerCase().includes(text);
      }}
      disabled={disabled}
    >
      <ComboboxTrigger
        render={
          <Button
            id={id}
            type="button"
            variant="field"
            role="combobox"
            aria-invalid={invalid || undefined}
            aria-describedby={describedBy}
          />
        }
      >
        <span className="truncate">{current?.label ?? "Choose a time zone"}</span>
      </ComboboxTrigger>
      <ComboboxContent>
        <ComboboxSearch aria-label="Search time zones" placeholder="Search time zones" />
        <ComboboxEmpty>No time zones match.</ComboboxEmpty>
        <ComboboxList>
          {(zone: ComboboxOption) => (
            <ComboboxItem key={zone.value} value={zone}>
              <span className="truncate">{zone.label}</span>
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}

export function RoutineEditor({
  editing,
  initial,
  pending,
  error,
  onSave,
  onCancel,
  onRestoreFocus,
}: {
  editing?: string;
  initial: RoutineDraft;
  pending: boolean;
  error?: Error | string | null;
  onSave: (draft: RoutineDraft) => void;
  onCancel: () => void;
  onRestoreFocus: () => void;
}) {
  const id = useId();
  const fieldsRef = useRef<HTMLDivElement>(null);
  const fieldId = (name: RoutineField) => `${id}-${name}`;
  const form = useForm({
    defaultValues: initial,
    validators: { onChange: routineDraftSchema, onSubmit: routineDraftSchema },
    onSubmit: ({ value }) => !pending && onSave(value),
    onSubmitInvalid: ({ value }) => {
      const found = routineErrors(value);
      const first = fieldOrder.find((name) => found[name]);
      if (first)
        fieldsRef.current?.querySelector<HTMLElement>(`#${CSS.escape(fieldId(first))}`)?.focus();
    },
  });
  const draft = useSelector(form.store, (state) => state.values);
  const submitted = useSelector(form.store, (state) => state.submissionAttempts > 0);
  const [schedule, setSchedule] = useState<Schedule>(() => parseSchedule(initial.cron));
  const errors = submitted ? routineErrors(draft) : {};
  const cron = scheduleCron(schedule);
  const setScheduleField = (change: Partial<Schedule>) => {
    const next = { ...schedule, ...change };
    setSchedule(next);
    form.setFieldValue("cron", scheduleCron(next));
  };
  return (
    <FormDialog
      title={editing ? `Edit ${editing}` : "New routine"}
      description={null}
      saveLabel={editing ? "Save" : "Create routine"}
      size="lg"
      pending={pending}
      error={error}
      onClose={onCancel}
      onRestoreFocus={onRestoreFocus}
      onSubmit={() => form.handleSubmit()}
    >
      <div ref={fieldsRef} className="contents">
        <TextField
          id={fieldId("name")}
          label="Name"
          placeholder="For example: Weekly design digest"
          maxLength={routineLimits.name}
          value={draft.name}
          error={errors.name}
          onChange={(value) => form.setFieldValue("name", value)}
        />
        <TextField
          id={fieldId("prompt")}
          label="What should it do?"
          multiline
          rows={4}
          maxLength={routineLimits.prompt}
          placeholder="For example: Summarize open design-review threads and list the top issues."
          value={draft.prompt}
          error={errors.prompt}
          onChange={(value) => form.setFieldValue("prompt", value)}
        />
        <FieldSet>
          <FieldLegend>Schedule</FieldLegend>
          {schedule.frequency !== "custom" && (
            <FieldDescription aria-live="polite">{describeSchedule(cron)}.</FieldDescription>
          )}
          <SegmentedControl
            aria-label="Repeats"
            value={schedule.frequency}
            options={frequencies}
            disabled={pending}
            onValueChange={(frequency) =>
              setScheduleField(frequency === "custom" ? { frequency, cron } : { frequency })
            }
          />
          {schedule.frequency === "custom" && (
            <TextField
              id={fieldId("cron")}
              label="Cron expression"
              description="Five fields: minute, hour, day of month, month, and weekday."
              placeholder="0 9 * * 1-5"
              maxLength={routineLimits.cron}
              value={schedule.cron}
              error={errors.cron}
              onChange={(value) => setScheduleField({ cron: value })}
            />
          )}
          <div
            className={
              schedule.frequency === "weekly"
                ? "grid min-w-0 gap-4 sm:grid-cols-3"
                : "grid min-w-0 gap-4 sm:grid-cols-2"
            }
          >
            {schedule.frequency === "weekly" && (
              <SelectField
                label="On"
                value={String(schedule.cronWeekday)}
                onChange={(value) => setScheduleField({ cronWeekday: Number(value) })}
                options={weekdays}
              />
            )}
            {schedule.frequency !== "custom" && (
              <SelectField
                label="At"
                value={schedule.time}
                onChange={(value) => setScheduleField({ time: value })}
                options={timeOptions(schedule.time)}
              />
            )}
            <LabeledField
              id={fieldId("timezone")}
              label="Time zone"
              invalid={Boolean(errors.timezone)}
              errorMessage={errors.timezone}
              renderControl={({ id: controlId, invalid, describedBy }) => (
                <TimeZonePicker
                  id={controlId}
                  value={draft.timezone}
                  invalid={invalid}
                  describedBy={describedBy}
                  disabled={pending}
                  onChange={(zone) => form.setFieldValue("timezone", zone)}
                />
              )}
            />
          </div>
          <RoutineEndingFields
            draft={draft}
            errors={errors}
            pending={pending}
            fieldId={fieldId}
            onChange={(changes) => {
              if (changes.expiresAt !== undefined)
                form.setFieldValue("expiresAt", changes.expiresAt);
              if (changes.expiresInDays !== undefined)
                form.setFieldValue("expiresInDays", changes.expiresInDays);
              if (changes.maxRuns !== undefined) form.setFieldValue("maxRuns", changes.maxRuns);
            }}
          />
        </FieldSet>
        <Field orientation="horizontal">
          <FieldContent>
            <FieldLabel htmlFor={`${id}-enabled`}>Active</FieldLabel>
            {draft.enabled && <SourceWarning source="schedule" />}
          </FieldContent>
          <Switch
            id={`${id}-enabled`}
            checked={draft.enabled}
            onCheckedChange={(checked) => form.setFieldValue("enabled", checked)}
          />
        </Field>
      </div>
    </FormDialog>
  );
}
