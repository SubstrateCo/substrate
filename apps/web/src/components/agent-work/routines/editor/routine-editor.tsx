import { routineLimits } from "@substrate/contracts/agent-work";

import { useForm, useSelector } from "@tanstack/react-form";

import { useId, useRef, useState } from "react";

import { SourceWarning, TextField } from "../../work-ui";
import {
  clockValue,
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
import { SearchableSelect, SearchableSelectItem } from "@/components/forms/searchable-select";
import { SegmentedControl } from "@/components/forms/segmented-control";
import { SelectField } from "@/components/forms/select-field";
import { Button } from "@/components/ui/button";
import { CommandGroup } from "@/components/ui/command";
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
import { Plus, X } from "lucide-react";

const frequencies = [
  { value: "daily", label: "Every day" },
  { value: "weekdays", label: "Weekdays" },
  { value: "weekly", label: "Weekly" },
  { value: "custom", label: "Advanced" },
] as const satisfies readonly { value: Frequency; label: string }[];

const weekdays = weekdayNames.map((day, index) => ({ value: String(index), label: day }));

function ScheduleTimes({
  schedule,
  onChange,
  disabled,
}: {
  schedule: Schedule;
  onChange: (change: Partial<Schedule>) => void;
  disabled: boolean;
}) {
  const { hours, minute } = schedule;
  const multiple = hours.length > 1;
  const nextHour = Array.from({ length: 24 }, (_, i) => (hours.at(-1)! + i + 1) % 24).find(
    (hour) => !hours.includes(hour),
  );
  return (
    <div className="grid gap-2">
      <div className="grid gap-2 sm:grid-cols-2">
        {hours.map((hour, index) => {
          const time = clockValue(hour, minute);
          return (
            <div key={hour} className="flex items-end gap-1">
              <div className="min-w-0 flex-1">
                <SelectField
                  label={multiple ? `Time ${index + 1}` : "At"}
                  value={time}
                  options={timeOptions(time, hours)}
                  disabled={disabled}
                  onChange={(value) => {
                    const [h, m] = value.split(":").map(Number);
                    onChange({
                      hours: hours.map((old, i) => (i === index ? h! : old)),
                      minute: m!,
                    });
                  }}
                />
              </div>
              {multiple && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  disabled={disabled}
                  aria-label={`Remove time ${index + 1}`}
                  onClick={() => onChange({ hours: hours.filter((_, i) => i !== index) })}
                >
                  <X aria-hidden />
                </Button>
              )}
            </div>
          );
        })}
      </div>
      {nextHour !== undefined && (
        <div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={disabled}
            onClick={() => onChange({ hours: [...hours, nextHour] })}
          >
            <Plus aria-hidden />
            Add another time
          </Button>
        </div>
      )}
      {multiple && <FieldDescription>All times use the same minute of the hour.</FieldDescription>}
    </div>
  );
}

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
  invalid: boolean;
  describedBy?: string;
  disabled: boolean;
  onChange: (zone: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const zones = timeZones(value).map((zone) => ({
    value: zone,
    label: formatTimeZone(zone),
  }));
  const current = zones.find((zone) => zone.value === value) ?? null;
  return (
    <SearchableSelect
      open={open}
      onOpenChange={setOpen}
      disabled={disabled}
      trigger={
        <Button
          id={id}
          type="button"
          variant="field"
          role="combobox"
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
        />
      }
      triggerContent={<span className="truncate">{current?.label ?? "Choose a time zone"}</span>}
      searchLabel="Search time zones"
      empty="No time zones match."
    >
      <CommandGroup>
        {zones.map((zone) => (
          <SearchableSelectItem
            key={zone.value}
            value={zone.label}
            keywords={[zone.value]}
            selected={zone.value === value}
            onSelect={() => {
              onChange(zone.value);
              setOpen(false);
            }}
          >
            <span className="truncate">{zone.label}</span>
          </SearchableSelectItem>
        ))}
      </CommandGroup>
    </SearchableSelect>
  );
}

export function RoutineEditor({
  editing,
  initial,
  pending,
  disabled = false,
  error,
  onSave,
  onCancel,
  onRestoreFocus,
}: {
  editing?: string;
  initial: RoutineDraft;
  pending: boolean;
  disabled?: boolean;
  error: Error | string | null;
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
    onSubmit: ({ value }) => !pending && !disabled && onSave(value),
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
      disabled={disabled}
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
            <FieldDescription aria-live="polite">
              {describeSchedule(cron, "short")}.
            </FieldDescription>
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
          {schedule.frequency !== "custom" && (
            <ScheduleTimes schedule={schedule} onChange={setScheduleField} disabled={pending} />
          )}
          <div
            className={
              schedule.frequency === "weekly" ? "grid min-w-0 gap-4 sm:grid-cols-2" : "min-w-0"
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
