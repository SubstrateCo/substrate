import type {
  AccountNotificationPreferences,
  NotificationFlashMode,
  NotificationPreview,
  NotificationSchedule,
  WorkspaceNotificationPreferences,
} from "@substrate/contracts/notifications/preferences";
import { notificationLevels } from "@substrate/contracts/notifications/preferences";

import { timeOptions, weekdayNames } from "@/components/agent-work/routines/schedule";
import { OptionSelect } from "@/components/forms/option-select";
import {
  SettingsCard,
  SettingsRow,
  SettingsSection,
  SettingsToggle,
} from "@/components/layout/settings-section";
import { Separator } from "@/components/ui/separator";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useMediaQuery } from "@/hooks/use-media-query";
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

const pauseChoices = [
  "off",
  "30m",
  "1h",
  "8h",
  "tomorrow",
  "forever",
] as const satisfies readonly MuteChoice[];
const workspaceMuteChoices = [
  "off",
  "1h",
  "8h",
  "24h",
  "forever",
] as const satisfies readonly MuteChoice[];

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

const levelOptions = notificationLevels.map((level) => ({
  value: level,
  label: levelLabels[level],
}));

function pauseDescription(state: MuteState) {
  if (state.kind === "forever") return "Alerts are paused until you turn them back on.";
  if (state.kind === "until") return `Alerts are paused until ${formatDateTime(state.until)}.`;
  return "Stop all alerts on every workspace for a time.";
}

export function AlertSettings(props: AccountSettingsProps) {
  const { preferences, pending, onChange } = props;
  const mobile = useMediaQuery("(max-width: 767px)");
  const off = !preferences.alertsEnabled;
  const pause = muteState(preferences.pausedUntil);
  return (
    <SettingsSection
      title="Alerts"
      description={
        mobile
          ? "Alerts are system notifications in the desktop app and on devices with push notifications on. These settings apply across your devices. Every item stays in your notification feed, even when alerts are off."
          : "Alerts are system notifications on this computer. Every item stays in your notification feed, even when alerts are off."
      }
    >
      <SettingsCard>
        <div className="min-w-0">
          <SettingsToggle
            label="Show alerts"
            id="notification-alerts"
            description="Turn off to stop alerts on every workspace."
            checked={preferences.alertsEnabled}
            disabled={pending}
            onCheckedChange={(alertsEnabled) => onChange({ alertsEnabled })}
          />
          <Separator />
          <MuteSelect
            label="Pause alerts"
            id="notification-pause"
            description={pauseDescription(pause)}
            state={pause}
            choices={pauseChoices}
            disabled={pending || off}
            onChange={(choice) => onChange({ pausedUntil: muteUntil(choice) })}
          />
          <Separator />
          <NotificationScheduleRows {...props} />
        </div>
      </SettingsCard>
    </SettingsSection>
  );
}

export function AlertAppearanceSettings({ preferences, pending, onChange }: AccountSettingsProps) {
  const mobile = useMediaQuery("(max-width: 767px)");
  return (
    <SettingsSection title="Appearance">
      <SettingsCard>
        <div className="min-w-0">
          <SettingSelect
            label="Preview"
            id="notification-preview"
            description={previewDescriptions[preferences.preview]}
            value={preferences.preview}
            options={previewOptions}
            disabled={pending}
            onChange={(preview) => onChange({ preview })}
          />
          <Separator />
          <SettingsToggle
            label="Sound"
            id="notification-sound"
            checked={preferences.sound}
            disabled={pending}
            onCheckedChange={(sound) => onChange({ sound })}
          />
          {(!mobile || attentionBridge()) && (
            <>
              <Separator />
              <SettingSelect
                label="Flash taskbar"
                id="notification-flash"
                description="Flash the taskbar or Dock icon when an alert arrives. When away flashes only after you stop using this computer."
                value={preferences.flash}
                options={flashOptions}
                disabled={pending}
                onChange={(flash) => onChange({ flash })}
              />
            </>
          )}
        </div>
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
      <SettingsCard>
        <div className="min-w-0">
          <SettingSelect
            label="Channels"
            id="notification-channels"
            description="The default for channels. DMs and groups use All. Change one conversation from its menu."
            value={preferences.channels}
            options={levelOptions}
            disabled={pending}
            onChange={(channels) => onChange({ channels })}
          />
          <Separator />
          <SettingsToggle
            label="Task assignments"
            id="notification-assignments"
            description="Alert when someone assigns a task to you."
            checked={preferences.assignments}
            disabled={pending}
            onCheckedChange={(assignments) => onChange({ assignments })}
          />
          <Separator />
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
        </div>
      </SettingsCard>
    </SettingsSection>
  );
}

const pad = (value: number) => String(value).padStart(2, "0");
const clock = (minutes: number) => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
const minutes = (time: string) => {
  const [hour = 0, minute = 0] = time.split(":").map(Number);
  return hour * 60 + minute;
};

function windowOptions(current: number, other: number) {
  const excluded = clock(other);
  return timeOptions(clock(current)).filter((option) => option.value !== excluded);
}

const defaultSchedule = { days: [1, 2, 3, 4, 5], start: 9 * 60, end: 18 * 60 };

function NotificationScheduleRows({ preferences, pending, onChange }: AccountSettingsProps) {
  const { schedule } = preferences;
  const disabled = pending || !preferences.alertsEnabled;
  const save = (change: Partial<Omit<NotificationSchedule, "timeZone">>) =>
    onChange({
      schedule: { ...(schedule ?? defaultSchedule), ...change, timeZone: localTimeZone() },
    });
  return (
    <>
      <SettingsToggle
        label="Schedule"
        id="notification-schedule"
        description={
          schedule
            ? `You get alerts only on the chosen days and hours. Times use ${formatTimeZone(schedule.timeZone)}.`
            : "Get alerts only on the days and hours you choose."
        }
        checked={schedule !== null}
        disabled={disabled}
        onCheckedChange={(checked) => (checked ? save({}) : onChange({ schedule: null }))}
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
                disabled={disabled}
                onValueChange={(values) => {
                  if (values.length) save({ days: values.map(Number).sort((a, b) => a - b) });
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
          <SettingSelect
            label="From"
            id="notification-schedule-start"
            value={clock(schedule.start)}
            options={windowOptions(schedule.start, schedule.end)}
            disabled={disabled}
            onChange={(value) => save({ start: minutes(value) })}
          />
          <SettingSelect
            label="To"
            id="notification-schedule-end"
            description={schedule.end < schedule.start ? "Ends the next day." : undefined}
            value={clock(schedule.end)}
            options={windowOptions(schedule.end, schedule.start)}
            disabled={disabled}
            onChange={(value) => save({ end: minutes(value) })}
          />
        </>
      )}
    </>
  );
}

type SelectRow = {
  id: string;
  label: string;
  description?: string;
  disabled?: boolean;
};

function SettingSelect<T extends string>({
  id,
  label,
  description,
  ...select
}: SelectRow & {
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <SettingsRow
      label={label}
      description={description}
      htmlFor={id}
      control={
        <div className="grid w-56">
          <OptionSelect {...select} trigger={{ id, width: "fill" }} />
        </div>
      }
    />
  );
}

const timedMute = "until";

function MuteSelect({
  state,
  choices,
  onChange,
  ...row
}: SelectRow & {
  state: MuteState;
  choices: readonly MuteChoice[];
  onChange: (choice: MuteChoice) => void;
}) {
  const options: { value: MuteChoice | typeof timedMute; label: string }[] = choices.map(
    (choice) => ({ value: choice, label: muteLabels[choice] }),
  );
  if (state.kind === "until")
    options.splice(1, 0, { value: timedMute, label: `Until ${formatDateTime(state.until)}` });
  return (
    <SettingSelect
      {...row}
      value={state.kind}
      options={options}
      onChange={(value) => {
        if (value !== timedMute) onChange(value);
      }}
    />
  );
}
