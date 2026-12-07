import { routineLimits } from "@substrate/contracts/agent-work";
import {
  routineErrors,
  type RoutineDraft,
} from "@substrate/contracts/agent-work/presentation/routines/routine-draft";
import {
  dateInZone,
  durationExpiration,
  endOfMonthDate,
  expirationThroughDate,
  initialRoutineEnding,
  routineEndings,
  type RoutineEnding,
} from "@substrate/contracts/agent-work/presentation/routines/routine-ending";
import {
  describeSchedule,
  parseSchedule,
  scheduleCron,
  timeOptions,
  weekdayNames,
  type Frequency,
  type Schedule,
} from "@substrate/contracts/agent-work/presentation/routines/schedule";
import { formatTimeZone, formatZonedDateTime } from "@substrate/contracts/format/date";

import { useState } from "react";
import { View } from "react-native";

import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Text } from "@/components/ui/text";
import { timeZoneChoices } from "@/features/agent-work/time-zones";
import { DateField, SelectField, SwitchField, TextField } from "@/features/records/ui/fields";
import { FormSheet } from "@/features/records/ui/sheet";

const frequencies = [
  { value: "daily", label: "Every day" },
  { value: "weekdays", label: "Weekdays" },
  { value: "weekly", label: "Weekly" },
  { value: "custom", label: "Custom" },
] as const satisfies readonly { value: Frequency; label: string }[];

const wholeNumber = (text: string) => (/^\d+$/.test(text) ? Number(text) : Number.NaN);

function TimeZoneField({
  value,
  error,
  onChange,
}: {
  value: string;
  error?: string;
  onChange: (zone: string) => void;
}) {
  const [search, setSearch] = useState("");
  return (
    <View className="gap-1">
      <SelectField
        label="Time zone"
        value={value}
        searchable
        search={search}
        onSearch={setSearch}
        choices={timeZoneChoices(value, search).map((zone) => ({
          value: zone,
          label: formatTimeZone(zone),
          description: zone,
        }))}
        onChange={onChange}
      />
      {error ? <Text className="text-xs text-destructive">{error}</Text> : null}
    </View>
  );
}

/** A routine's name, instructions, schedule, time zone and end, in a form sheet. */
export function RoutineEditor({
  editing,
  initial,
  pending,
  error,
  onSave,
  onClose,
}: {
  editing?: string;
  initial: RoutineDraft;
  pending: boolean;
  error?: unknown;
  onSave: (draft: RoutineDraft) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(initial);
  const [submitted, setSubmitted] = useState(false);
  const [schedule, setSchedule] = useState<Schedule>(() => parseSchedule(initial.cron));
  const [ending, setEnding] = useState<RoutineEnding>(() => initialRoutineEnding(initial));
  const errors = submitted ? routineErrors(draft) : {};
  const cron = scheduleCron(schedule);
  const change = (changes: Partial<RoutineDraft>) =>
    setDraft((current) => ({ ...current, ...changes }));
  const setScheduleField = (next: Partial<Schedule>) => {
    const value = { ...schedule, ...next };
    setSchedule(value);
    change({ cron: scheduleCron(value) });
  };
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);
  const summary = schedule.frequency === "custom" ? null : `${describeSchedule(cron)}.`;
  const date =
    draft.expiresAt && Number.isFinite(Date.parse(draft.expiresAt))
      ? dateInZone(Date.parse(draft.expiresAt) - 1, draft.timezone)
      : "";
  const validDuration =
    draft.expiresInDays != null &&
    Number.isInteger(draft.expiresInDays) &&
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
  const time = (
    <SelectField
      label="At"
      value={schedule.time}
      choices={timeOptions(schedule.time)}
      onChange={(value) => setScheduleField({ time: value })}
    />
  );
  return (
    <FormSheet
      title={editing ? `Edit ${editing}` : "New routine"}
      saveLabel={editing ? "Save" : "Create routine"}
      snapPoints={["88%"]}
      dirty={dirty}
      pending={pending}
      error={error}
      onClose={onClose}
      onSave={() => {
        setSubmitted(true);
        if (!Object.keys(routineErrors(draft)).length && !pending) onSave(draft);
      }}
    >
      <TextField
        label="Name"
        placeholder="For example: Weekly design digest"
        maxLength={routineLimits.name}
        value={draft.name}
        error={errors.name}
        onChange={(name) => change({ name })}
      />
      <TextField
        label="What should it do?"
        multiline
        placeholder="For example: Summarize open design-review threads and list the top issues."
        maxLength={routineLimits.prompt}
        value={draft.prompt}
        error={errors.prompt}
        onChange={(prompt) => change({ prompt })}
      />
      <View className="gap-3">
        <Text className="text-sm font-medium" accessibilityRole="header">
          Schedule
        </Text>
        {summary ? (
          <Text accessibilityLiveRegion="polite" className="text-xs text-muted-foreground">
            {summary}
          </Text>
        ) : null}
        <SegmentedControl
          accessibilityLabel="Repeats"
          value={schedule.frequency}
          options={frequencies}
          onValueChange={(frequency) =>
            setScheduleField(frequency === "custom" ? { frequency, cron } : { frequency })
          }
        />
        {schedule.frequency === "custom" ? (
          <TextField
            label="Cron expression"
            placeholder="0 9 * * 1-5"
            autoCapitalize="none"
            autoCorrect={false}
            maxLength={routineLimits.cron}
            value={schedule.cron}
            error={errors.cron}
            description="Five fields: minute, hour, day of month, month, and weekday."
            onChange={(value) => setScheduleField({ cron: value })}
          />
        ) : null}
        {schedule.frequency === "weekly" ? (
          <SelectField
            label="On"
            value={String(schedule.cronWeekday)}
            choices={weekdayNames.map((day, index) => ({ value: String(index), label: day }))}
            onChange={(value) => setScheduleField({ cronWeekday: Number(value) })}
          />
        ) : null}
        {schedule.frequency !== "custom" ? time : null}
        <TimeZoneField
          value={draft.timezone}
          error={errors.timezone}
          onChange={(timezone) => change({ timezone })}
        />
        <SelectField
          label="Ends"
          value={ending}
          choices={routineEndings}
          disabled={pending}
          onChange={(value) => {
            setEnding(value);
            change({
              expiresAt: value === "date" || value === "both" ? draft.expiresAt || "" : null,
              expiresInDays: value === "duration" ? 2 : null,
              maxRuns: value === "runs" || value === "both" ? (draft.maxRuns ?? 5) : null,
            });
          }}
        />
        {ending === "duration" ? (
          <TextField
            label="Number of days"
            keyboardType="number-pad"
            value={
              draft.expiresInDays != null && Number.isFinite(draft.expiresInDays)
                ? String(draft.expiresInDays)
                : ""
            }
            error={errors.expiresInDays}
            description={`From when you save. Each day is 24 hours. ${preview ?? ""}`.trim()}
            onChange={(text) => change({ expiresInDays: wholeNumber(text) })}
          />
        ) : null}
        {ending === "date" || ending === "both" ? (
          <View className="gap-2">
            <DateField
              label="Last day"
              value={date}
              description={preview}
              onChange={(value) =>
                change({ expiresAt: value ? expirationThroughDate(value, draft.timezone) : "" })
              }
            />
            {errors.expiresAt ? (
              <Text className="text-xs text-destructive">{errors.expiresAt}</Text>
            ) : null}
            <Button
              variant="outline"
              size="sm"
              className="self-start"
              disabled={pending}
              onPress={() =>
                change({
                  expiresAt: expirationThroughDate(endOfMonthDate(draft.timezone), draft.timezone),
                })
              }
            >
              <Text>End of this month</Text>
            </Button>
          </View>
        ) : null}
        {ending === "runs" || ending === "both" ? (
          <TextField
            label="Maximum runs"
            keyboardType="number-pad"
            value={
              draft.maxRuns != null && Number.isFinite(draft.maxRuns) ? String(draft.maxRuns) : ""
            }
            error={errors.maxRuns}
            description={`Total runs started, including failed runs. Pausing and edits do not reset the count.${ending === "both" ? " The first limit reached ends the routine." : ""}`}
            onChange={(text) => change({ maxRuns: wholeNumber(text) })}
          />
        ) : null}
      </View>
      <SwitchField
        label="Active"
        checked={draft.enabled}
        onChange={(enabled) => change({ enabled })}
      />
    </FormSheet>
  );
}
