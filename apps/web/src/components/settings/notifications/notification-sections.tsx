import {
  notificationLevels,
  type AccountNotificationPreferences,
  type NotificationFlashMode,
  type NotificationPreview,
  type NotificationSchedule,
  type WorkspaceNotificationPreferences,
} from "@substrate/contracts/notifications/preferences";

import { timeOptions, weekdayNames } from "@/components/agent-work/routines/schedule";
import {
  SettingsCard,
  SettingsRow,
  SettingsSection,
  SettingsSelect,
  SettingsToggle,
} from "@/components/layout/settings";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useMinWidth } from "@/hooks/media/use-media-query";
import { attentionBridge } from "@/lib/desktop/bridges";
import { formatDateTime, formatTimeZone, localTimeZone } from "@/lib/format/date";
import {
  levelLabels,
  muteLabels,
  muteState,
  muteUntil,
  type MuteChoice,
  type MuteState,
} from "@/lib/notifications/mute";

type AccountSettingsProps = {
  preferences: AccountNotificationPreferences;
  pending: boolean;
  onChange: (change: Partial<AccountNotificationPreferences>) => void;
};

const pauseChoices: readonly MuteChoice[] = ["off", "30m", "1h", "8h", "tomorrow", "forever"];
const workspaceMuteChoices: readonly MuteChoice[] = ["off", "1h", "8h", "24h", "forever"];
const previewOptions = [
  { value: "hidden", label: "Hidden" },
  { value: "sender", label: "Sender only" },
  { value: "full", label: "Full text" },
] as const satisfies readonly { value: NotificationPreview; label: string }[];
const previewDescriptions: Record<NotificationPreview, string> = {
  hidden: "Alerts show only what happened, such as “New message”. No names or text.",
  sender: "Alerts show who sent the message, but not the text.",
  full: "Names, message text and record titles can appear on your lock screen and in notification history.",
};
const flashOptions = [
  { value: "idle", label: "When away" },
  { value: "always", label: "Always" },
  { value: "never", label: "Never" },
] as const satisfies readonly { value: NotificationFlashMode; label: string }[];
const levelOptions = notificationLevels.map((value) => ({ value, label: levelLabels[value] }));
const defaultSchedule = { days: [1, 2, 3, 4, 5], start: 9 * 60, end: 18 * 60 };

const clock = (total: number) =>
  `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
const toMinutes = (time: string) => {
  const [hour = 0, minute = 0] = time.split(":").map(Number);
  return hour * 60 + minute;
};
const windowOptions = (current: number, other: number) => {
  const excluded = clock(other);
  return timeOptions(clock(current)).filter((option) => option.value !== excluded);
};

function pauseDescription(state: MuteState) {
  if (state.kind === "forever") return "Alerts are paused until you turn them back on.";
  if (state.kind === "until") return `Alerts are paused until ${formatDateTime(state.until)}.`;
  return "Stop all alerts on every workspace for a time.";
}

export function AlertSettings({ preferences, pending, onChange }: AccountSettingsProps) {
  const mobile = !useMinWidth("md");
  const pause = muteState(preferences.pausedUntil);
  const { schedule } = preferences;
  const scheduleDisabled = pending || !preferences.alertsEnabled;
  const saveSchedule = (change: Partial<Omit<NotificationSchedule, "timeZone">>) =>
    onChange({
      schedule: { ...(schedule ?? defaultSchedule), ...change, timeZone: localTimeZone() },
    });
  return (
    <SettingsSection
      title="Alerts"
      description={
        mobile
          ? "Alerts are system notifications in the desktop app and on devices with push notifications on. These settings apply across your devices. Every item stays in your notification feed, even when alerts are off."
          : "Alerts are system notifications on this computer. Every item stays in your notification feed, even when alerts are off."
      }
    >
      <SettingsCard divided>
        <SettingsToggle
          label="Show alerts"
          id="notification-alerts"
          description="Turn off to stop alerts on every workspace."
          checked={preferences.alertsEnabled}
          disabled={pending}
          onCheckedChange={(alertsEnabled) => onChange({ alertsEnabled })}
        />
        <MuteSelect
          label="Pause alerts"
          id="notification-pause"
          description={pauseDescription(pause)}
          state={pause}
          choices={pauseChoices}
          disabled={scheduleDisabled}
          onChange={(choice) => onChange({ pausedUntil: muteUntil(choice) })}
        />
        <SettingsToggle
          label="Schedule"
          id="notification-schedule"
          description={
            schedule
              ? `You get alerts only on the chosen days and hours. Times use ${formatTimeZone(schedule.timeZone)}.`
              : "Get alerts only on the days and hours you choose."
          }
          checked={schedule !== null}
          disabled={scheduleDisabled}
          onCheckedChange={(checked) => (checked ? saveSchedule({}) : onChange({ schedule: null }))}
        />
        {schedule && (
          <>
            <SettingsRow
              label="Days"
              control={
                <ToggleGroup
                  type="multiple"
                  variant="segmented"
                  aria-label="Days with alerts"
                  value={schedule.days.map(String)}
                  disabled={scheduleDisabled}
                  onValueChange={(values) => {
                    if (values.length)
                      saveSchedule({ days: values.map(Number).sort((a, b) => a - b) });
                  }}
                >
                  {weekdayNames.map((name, day) => (
                    <ToggleGroupItem key={name} value={String(day)} aria-label={name}>
                      {name.slice(0, 3)}
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
              }
            />
            <SettingsSelect
              label="From"
              id="notification-schedule-start"
              value={clock(schedule.start)}
              options={windowOptions(schedule.start, schedule.end)}
              disabled={scheduleDisabled}
              onChange={(value) => saveSchedule({ start: toMinutes(value) })}
            />
            <SettingsSelect
              label="To"
              id="notification-schedule-end"
              description={schedule.end < schedule.start ? "Ends the next day." : undefined}
              value={clock(schedule.end)}
              options={windowOptions(schedule.end, schedule.start)}
              disabled={scheduleDisabled}
              onChange={(value) => saveSchedule({ end: toMinutes(value) })}
            />
          </>
        )}
      </SettingsCard>
    </SettingsSection>
  );
}

export function AlertAppearanceSettings({ preferences, pending, onChange }: AccountSettingsProps) {
  const mobile = !useMinWidth("md");
  return (
    <SettingsSection title="Appearance">
      <SettingsCard divided>
        <SettingsSelect
          label="Preview"
          id="notification-preview"
          description={previewDescriptions[preferences.preview]}
          value={preferences.preview}
          options={previewOptions}
          disabled={pending}
          onChange={(preview) => onChange({ preview })}
        />
        <SettingsToggle
          label="Sound"
          id="notification-sound"
          checked={preferences.sound}
          disabled={pending}
          onCheckedChange={(sound) => onChange({ sound })}
        />
        {(!mobile || attentionBridge()) && (
          <SettingsSelect
            label="Flash taskbar"
            id="notification-flash"
            description="Flash the taskbar or Dock icon when an alert arrives. When away flashes only after you stop using this computer."
            value={preferences.flash}
            options={flashOptions}
            disabled={pending}
            onChange={(flash) => onChange({ flash })}
          />
        )}
      </SettingsCard>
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
  onChange: (
    change: Partial<
      Pick<WorkspaceNotificationPreferences, "channels" | "assignments" | "mutedUntil">
    >,
  ) => void;
}) {
  const mute = muteState(preferences.mutedUntil);
  return (
    <SettingsSection
      title="This workspace"
      description="These settings apply only to you, in this workspace."
    >
      <SettingsCard divided>
        <SettingsSelect
          label="Channels"
          id="notification-channels"
          description="The default for channels. DMs and groups use All. Change one conversation from its menu."
          value={preferences.channels}
          options={levelOptions}
          disabled={pending}
          onChange={(channels) => onChange({ channels })}
        />
        <SettingsToggle
          label="Task assignments"
          id="notification-assignments"
          description="Alert when someone assigns a task to you."
          checked={preferences.assignments}
          disabled={pending}
          onCheckedChange={(assignments) => onChange({ assignments })}
        />
        <MuteSelect
          label="Mute workspace"
          id="notification-workspace-mute"
          description={
            mute.kind === "off"
              ? "Stop all alerts from this workspace, mentions too."
              : "All alerts from this workspace are off, mentions too."
          }
          state={mute}
          choices={workspaceMuteChoices}
          disabled={pending}
          onChange={(choice) => onChange({ mutedUntil: muteUntil(choice) })}
        />
      </SettingsCard>
    </SettingsSection>
  );
}

function MuteSelect({
  state,
  choices,
  onChange,
  ...row
}: {
  id: string;
  label: string;
  description?: string;
  disabled?: boolean;
  state: MuteState;
  choices: readonly MuteChoice[];
  onChange: (choice: MuteChoice) => void;
}) {
  const options: { value: MuteChoice | "until"; label: string }[] = choices.map((choice) => ({
    value: choice,
    label: muteLabels[choice],
  }));
  if (state.kind === "until")
    options.splice(1, 0, { value: "until", label: `Until ${formatDateTime(state.until)}` });
  return (
    <SettingsSelect
      {...row}
      value={state.kind}
      options={options}
      onChange={(value) => {
        if (value !== "until") onChange(value);
      }}
    />
  );
}
