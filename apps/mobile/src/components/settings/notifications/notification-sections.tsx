import { weekdayNames } from "@substrate/contracts/agent-work/presentation/routines/schedule";
import {
  levelLabels,
  muteLabels,
  muteState,
  muteUntil,
  pauseDescription,
  type MuteChoice,
  type MuteState,
} from "@substrate/contracts/notifications/mute";
import {
  notificationLevels,
  type AccountNotificationPreferences,
  type NotificationLevel,
  type NotificationPreview,
  type NotificationSchedule,
  type WorkspaceNotificationPreferences,
} from "@substrate/contracts/notifications/preferences";

import { useState, type ReactNode } from "react";
import { View } from "react-native";

import { DateTimeField } from "@/components/ui/date-time-field";
import { haptic } from "@/components/ui/haptics";
import { Pressable } from "@/components/ui/pressable";
import { SettingsRow, SettingsSection } from "@/components/ui/settings-list";
import { Switch } from "@/components/ui/switch";
import { Text } from "@/components/ui/text";
import type { PushStatus } from "@/features/notifications/push-state";
import type { AccountChange, WorkspaceChange } from "@/features/notifications/requests";
import { formatDateTime } from "@/features/records/format";
import { PickerSheet, type Choice } from "@/features/records/ui/sheet";
import { cn } from "@/lib/utils";

type ScheduleChange = Partial<Omit<NotificationSchedule, "timeZone">>;

const pauseChoices = ["off", "30m", "1h", "8h", "tomorrow", "forever"] as const;
const workspaceMuteChoices = ["off", "1h", "8h", "24h", "forever"] as const;

const previewChoices: Choice<NotificationPreview>[] = [
  { value: "hidden", label: "Hidden" },
  { value: "sender", label: "Sender only" },
  { value: "full", label: "Full text" },
];
const previewDescriptions: Record<NotificationPreview, string> = {
  hidden: "Alerts show only what happened, such as “New message”. No names or text.",
  sender: "Alerts show who sent the message, but not the text.",
  full: "Alerts show the message text. The text then stays in your system's notification history.",
};
const levelChoices: Choice<NotificationLevel>[] = notificationLevels.map((level) => ({
  value: level,
  label: levelLabels[level],
}));

const timedMute = "until";
type MuteValue = MuteChoice | typeof timedMute;

function muteChoices(state: MuteState, choices: readonly MuteChoice[]): Choice<MuteValue>[] {
  const options: Choice<MuteValue>[] = choices.map((choice) => ({
    value: choice,
    label: muteLabels[choice],
  }));
  if (state.kind === "until")
    options.splice(1, 0, { value: timedMute, label: `Until ${formatDateTime(state.until)}` });
  return options;
}

function muteValueLabel(state: MuteState) {
  if (state.kind === "until") return `Until ${formatDateTime(state.until)}`;
  return muteLabels[state.kind];
}

/** A zone's name with its current offset, such as "America / New York · UTC-5". */
function zoneLabel(zone: string) {
  const name = zone.replaceAll("_", " ").replaceAll("/", " / ");
  try {
    const offset = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "shortOffset" })
      .formatToParts(new Date())
      .find((part) => part.type === "timeZoneName")?.value;
    if (!offset) return name;
    const label = /^GMT([+-]0+(:00)?)?$/.test(offset) ? "UTC" : offset.replace("GMT", "UTC");
    return name === label ? name : `${name} · ${label}`;
  } catch {
    return name;
  }
}

const minutesToDate = (minutes: number) => {
  const date = new Date();
  date.setHours(Math.floor(minutes / 60), minutes % 60, 0, 0);
  return date;
};
const dateToMinutes = (date: Date) => date.getHours() * 60 + date.getMinutes();

type Picker<T extends string> = {
  title: string;
  choices: Choice<T>[];
  value: T;
  onSelect: (value: T) => void;
};

/** One choice opens a bottom-sheet list; the row shows the current value. */
function useSheetPicker() {
  const [sheet, setSheet] = useState<ReactNode>(null);
  const open = <T extends string>(picker: Picker<T>) =>
    setSheet(
      <PickerSheet<T>
        title={picker.title}
        choices={picker.choices}
        value={picker.value}
        onSelect={picker.onSelect}
        onClose={() => setSheet(null)}
      />,
    );
  return { open, sheet };
}

function SwitchRow({
  label,
  description,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  description?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <SettingsRow
      label={label}
      description={description}
      disabled={disabled}
      trailing={
        <Switch
          checked={checked}
          disabled={disabled}
          onCheckedChange={onChange}
          accessibilityLabel={label}
        />
      }
    />
  );
}

export function AlertSettings({
  preferences,
  pending,
  onChange,
  onScheduleChange,
}: {
  preferences: AccountNotificationPreferences;
  pending: boolean;
  onChange: (change: AccountChange) => void;
  onScheduleChange: (change: ScheduleChange) => void;
}) {
  const picker = useSheetPicker();
  const off = !preferences.alertsEnabled;
  const pause = muteState(preferences.pausedUntil);
  const schedule = preferences.schedule;
  return (
    <>
      <SettingsSection
        title="Alerts"
        description="Alerts are system notifications in the desktop app and on devices with push notifications on. These settings apply across your devices. Every item stays in your notification feed, even when alerts are off."
      >
        <SwitchRow
          label="Show alerts"
          description="Turn off to stop alerts on every workspace."
          checked={preferences.alertsEnabled}
          disabled={pending}
          onChange={(alertsEnabled) => onChange({ alertsEnabled })}
        />
        <SettingsRow
          label="Pause alerts"
          description={pauseDescription(preferences.pausedUntil, formatDateTime)}
          value={muteValueLabel(pause)}
          disabled={pending || off}
          onPress={() =>
            picker.open<MuteValue>({
              title: "Pause alerts",
              choices: muteChoices(pause, pauseChoices),
              value: pause.kind,
              onSelect: (value) => {
                if (value !== timedMute) onChange({ pausedUntil: muteUntil(value) });
              },
            })
          }
        />
        <SwitchRow
          label="Schedule"
          description={
            schedule
              ? `You get alerts only on the chosen days and hours. Times use ${zoneLabel(schedule.timeZone)}.`
              : "Get alerts only on the days and hours you choose."
          }
          checked={schedule !== null}
          disabled={pending || off}
          onChange={(checked) => (checked ? onScheduleChange({}) : onChange({ schedule: null }))}
        />
        {schedule ? (
          <ScheduleDays
            days={schedule.days}
            disabled={pending || off}
            onChange={(days) => onScheduleChange({ days })}
          />
        ) : null}
        {schedule ? (
          <TimeRow
            label="From"
            minutes={schedule.start}
            other={schedule.end}
            disabled={pending || off}
            onChange={(start) => onScheduleChange({ start })}
          />
        ) : null}
        {schedule ? (
          <TimeRow
            label="To"
            description={schedule.end < schedule.start ? "Ends the next day." : undefined}
            minutes={schedule.end}
            other={schedule.start}
            disabled={pending || off}
            onChange={(end) => onScheduleChange({ end })}
          />
        ) : null}
      </SettingsSection>
      {picker.sheet}
    </>
  );
}

/** The days with alerts. At least one stays chosen, as on the web. */
function ScheduleDays({
  days,
  disabled,
  onChange,
}: {
  days: readonly number[];
  disabled: boolean;
  onChange: (days: number[]) => void;
}) {
  return (
    <View className={cn("gap-2 px-4 py-2.5", disabled && "opacity-50")}>
      <Text className="text-[15px]">Days</Text>
      <View
        className="flex-row gap-0.5 rounded-lg bg-muted p-0.5"
        accessibilityLabel="Days with alerts"
      >
        {weekdayNames.map((name, day) => {
          const on = days.includes(day);
          return (
            <Pressable
              key={name}
              role="checkbox"
              pressScale={false}
              disabled={disabled}
              accessibilityLabel={name}
              accessibilityState={{ checked: on, disabled }}
              onPress={() => {
                const next = on ? days.filter((item) => item !== day) : [...days, day];
                if (!next.length) return;
                haptic("selection");
                onChange(next.toSorted((a, b) => a - b));
              }}
              className={cn(
                "min-h-11 flex-1 items-center justify-center rounded-md",
                on && "bg-background shadow-sm",
              )}
            >
              <Text
                className={cn(
                  "text-xs font-medium",
                  on ? "text-foreground" : "text-muted-foreground",
                )}
              >
                {name.slice(0, 3)}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

/** A schedule edge on the system time picker. It cannot equal the other edge. */
function TimeRow({
  label,
  description,
  minutes,
  other,
  disabled,
  onChange,
}: {
  label: string;
  description?: string;
  minutes: number;
  other: number;
  disabled: boolean;
  onChange: (minutes: number) => void;
}) {
  return (
    <SettingsRow
      label={label}
      description={description}
      trailing={
        <DateTimeField
          mode="time"
          label={label}
          value={minutesToDate(minutes)}
          disabled={disabled}
          className="min-h-10 w-36"
          onChange={(date) => {
            const next = date ? dateToMinutes(date) : minutes;
            if (next !== other && next !== minutes) onChange(next);
          }}
        />
      }
    />
  );
}

export function AppearanceSettings({
  preferences,
  pending,
  onChange,
}: {
  preferences: AccountNotificationPreferences;
  pending: boolean;
  onChange: (change: AccountChange) => void;
}) {
  const picker = useSheetPicker();
  return (
    <>
      <SettingsSection title="Appearance">
        <SettingsRow
          label="Preview"
          description={previewDescriptions[preferences.preview]}
          value={previewChoices.find((choice) => choice.value === preferences.preview)?.label}
          disabled={pending}
          onPress={() =>
            picker.open<NotificationPreview>({
              title: "Preview",
              choices: previewChoices,
              value: preferences.preview,
              onSelect: (preview) => onChange({ preview }),
            })
          }
        />
        <SwitchRow
          label="Sound"
          checked={preferences.sound}
          disabled={pending}
          onChange={(sound) => onChange({ sound })}
        />
      </SettingsSection>
      {picker.sheet}
    </>
  );
}

const pushDescriptions = {
  blocked: "Notifications from Substrate are off in your system settings. Tap to allow them.",
  off: "Show alerts on this device, even when Substrate is closed. Your alert settings still apply.",
  on: "This device shows alerts, even when Substrate is closed. Your alert settings still apply.",
};

/** Push on this device. Blocked opens the system settings; unsupported says why. */
export function PushSettings({
  status,
  pending,
  onChange,
  onOpenSettings,
}: {
  status: PushStatus | undefined;
  pending: boolean;
  onChange: (enabled: boolean) => void;
  onOpenSettings: () => void;
}) {
  const state = status?.state;
  const description =
    state === undefined || state === "unsupported" ? status?.reason : pushDescriptions[state];
  return (
    <SettingsSection title="This device">
      {state === "blocked" ? (
        <SettingsRow
          label="Push notifications"
          description={description}
          value="Off"
          onPress={onOpenSettings}
        />
      ) : (
        <SwitchRow
          label="Push notifications"
          description={description}
          checked={state === "on"}
          disabled={pending || state === undefined || state === "unsupported"}
          onChange={onChange}
        />
      )}
    </SettingsSection>
  );
}

export function WorkspaceAlertSettings({
  preferences,
  pending,
  onChange,
}: {
  preferences: WorkspaceNotificationPreferences;
  pending: boolean;
  onChange: (change: WorkspaceChange) => void;
}) {
  const picker = useSheetPicker();
  const mute = muteState(preferences.mutedUntil);
  return (
    <>
      <SettingsSection
        title="This workspace"
        description="These settings apply only to you, in this workspace."
      >
        <SettingsRow
          label="Channels"
          description="The default for channels. DMs and groups use All. Change one conversation from its menu."
          value={levelLabels[preferences.channels]}
          disabled={pending}
          onPress={() =>
            picker.open<NotificationLevel>({
              title: "Channels",
              choices: levelChoices,
              value: preferences.channels,
              onSelect: (channels) => onChange({ channels }),
            })
          }
        />
        <SwitchRow
          label="Task assignments"
          description="Alert when someone assigns a task to you."
          checked={preferences.assignments}
          disabled={pending}
          onChange={(assignments) => onChange({ assignments })}
        />
        <SettingsRow
          label="Mute workspace"
          description={
            mute.kind === "off"
              ? "Stop all alerts from this workspace, mentions too."
              : "All alerts from this workspace are off, mentions too."
          }
          value={muteValueLabel(mute)}
          disabled={pending}
          onPress={() =>
            picker.open<MuteValue>({
              title: "Mute workspace",
              choices: muteChoices(mute, workspaceMuteChoices),
              value: mute.kind,
              onSelect: (value) => {
                if (value !== timedMute) onChange({ mutedUntil: muteUntil(value) });
              },
            })
          }
        />
      </SettingsSection>
      {picker.sheet}
    </>
  );
}
