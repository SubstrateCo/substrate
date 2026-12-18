import type {
  MeetingReminderSettings,
  reminderLeadMinutes,
} from "@substrate/contracts/desktop/screen-notifications-ipc";
import type { DesktopSettingsAPI } from "@substrate/contracts/desktop/settings-ipc";

import { useQuery } from "@tanstack/react-query";

import { DictationPreference } from "@/components/dictation/dictation-preference";
import { ErrorState } from "@/components/feedback/states/error-state";
import { OptionSelect } from "@/components/forms/option-select";
import { SettingsCard, SettingsRow, SettingsSection } from "@/components/layout/settings";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { desktopSettingsBridge } from "@/lib/desktop/bridges";
import { useDesktopSettingsUpdate, useMeetingRemindersUpdate } from "@/queries/desktop/mutations";
import { desktopSettingsQueryOptions } from "@/queries/desktop/settings";
import { toast } from "sonner";

const settingError = () => toast.error("We couldn’t change this setting. Try again.");
const leadLabels: Record<(typeof reminderLeadMinutes)[number], string> = {
  0: "At start",
  1: "1 minute before",
  2: "2 minutes before",
  5: "5 minutes before",
  10: "10 minutes before",
};
const leadOptions = Object.entries(leadLabels).map(([value, label]) => ({ value, label }));
const isLead = (value: number): value is MeetingReminderSettings["leadMinutes"] =>
  Object.hasOwn(leadLabels, value);
const switchLoading = (
  <div className="h-5 w-9">
    <Skeleton role="status" aria-label="Loading" />
  </div>
);

export function DesktopPreferences() {
  const bridge = desktopSettingsBridge();
  return bridge ? <DesktopPreferencesCard bridge={bridge} /> : null;
}

function DesktopPreferencesCard({ bridge }: { bridge: DesktopSettingsAPI }) {
  const settings = useQuery(desktopSettingsQueryOptions(bridge));
  const updateLogin = useDesktopSettingsUpdate(bridge);
  const updateReminders = useMeetingRemindersUpdate(bridge);
  const reminders = settings.data?.meetingReminders;
  const saveReminders = (next: MeetingReminderSettings) =>
    updateReminders.mutate(next, { onError: settingError });
  return (
    <SettingsSection
      title="Desktop"
      description="Your agents run on this computer while Substrate is open."
    >
      {settings.isError ? (
        <ErrorState
          variant="compact"
          title="Couldn’t load desktop settings"
          onRetry={() => void settings.refetch()}
        />
      ) : (
        <SettingsCard divided>
          <SettingsRow
            label="Open at login"
            htmlFor="desktop-launch-at-login"
            description="Start hidden in the tray when you sign in to this computer, so agents keep running."
            control={
              settings.data ? (
                <Switch
                  id="desktop-launch-at-login"
                  checked={settings.data.launchAtLogin}
                  disabled={updateLogin.isPending}
                  onCheckedChange={(enabled) =>
                    updateLogin.mutate(enabled, { onError: settingError })
                  }
                />
              ) : (
                switchLoading
              )
            }
          />
          <SettingsRow
            label="Meeting reminders"
            htmlFor="desktop-meeting-reminders"
            description="Shows a card at the top-right of your screen, above other apps. Doesn’t follow Windows Focus or Do Not Disturb."
            control={
              reminders ? (
                <Switch
                  id="desktop-meeting-reminders"
                  checked={reminders.enabled}
                  disabled={updateReminders.isPending}
                  onCheckedChange={(enabled) => saveReminders({ ...reminders, enabled })}
                />
              ) : (
                switchLoading
              )
            }
          />
          <SettingsRow
            label="Remind me"
            htmlFor="desktop-meeting-reminder-lead"
            control={
              reminders ? (
                <div className="grid w-44">
                  <OptionSelect
                    value={String(reminders.leadMinutes)}
                    disabled={!reminders.enabled || updateReminders.isPending}
                    options={leadOptions}
                    onChange={(value) => {
                      const leadMinutes = Number(value);
                      if (isLead(leadMinutes)) saveReminders({ ...reminders, leadMinutes });
                    }}
                    trigger={{ id: "desktop-meeting-reminder-lead", width: "fill" }}
                  />
                </div>
              ) : (
                <div className="h-9 w-44">
                  <Skeleton role="status" aria-label="Loading" />
                </div>
              )
            }
          />
          <DictationPreference />
        </SettingsCard>
      )}
    </SettingsSection>
  );
}
