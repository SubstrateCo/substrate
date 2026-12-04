import type {
  AccountNotificationPreferences,
  NotificationSchedule,
} from "@substrate/contracts/notifications/preferences";

import { useQuery } from "@tanstack/react-query";

import {
  AlertAppearanceSettings,
  AlertSettings,
  WorkspaceAlertSettings,
} from "./notification-sections";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { StaleNotice } from "@/components/feedback/states/stale-notice";
import { SettingsPanel } from "@/components/layout/settings-page";
import {
  SettingsCard,
  SettingsSection,
  SettingsToggle,
} from "@/components/layout/settings-section";
import { isDesktop } from "@/lib/desktop/auth";
import { localTimeZone } from "@/lib/format/date";
import type { PushState } from "@/lib/push/support";
import { resourceState } from "@/lib/resource-state";
import {
  accountNotificationPreferencesOptions,
  useUpdateAccountNotificationPreferences,
  useUpdateWorkspaceNotificationPreferences,
  workspaceNotificationPreferencesOptions,
} from "@/queries/notifications/preferences";
import { pushStateOptions, useSetPush } from "@/queries/notifications/push";
import { toast } from "sonner";

const settingError = () => toast.error("We couldn’t change this setting. Try again.");

const defaultSchedule = { days: [1, 2, 3, 4, 5], start: 9 * 60, end: 18 * 60 };

export function NotificationSettings({
  userId,
  organizationId,
}: {
  userId: string;
  organizationId: string | null;
}) {
  const account = useQuery({
    ...accountNotificationPreferencesOptions(userId),
    retryOnMount: false,
  });
  const update = useUpdateAccountNotificationPreferences(userId);
  const state = resourceState(account);
  const save = (change: Partial<AccountNotificationPreferences>) =>
    update.mutate(change, { onError: settingError });
  const saveSchedule = (
    current: NotificationSchedule | null,
    change: Partial<Omit<NotificationSchedule, "timeZone">>,
  ) => {
    const { timeZone: _, ...base } = current ?? { ...defaultSchedule, timeZone: "" };
    save({ schedule: { ...base, ...change, timeZone: localTimeZone() } });
  };
  const retry = () => void account.refetch();
  return (
    <SettingsPanel
      title="Notifications"
      description="Choose when Substrate alerts you and what alerts show."
    >
      <div className="min-w-0 space-y-6">
        {state.status === "loading" && <LoadingState label="Loading notification settings" />}
        {state.status === "stale" && (
          <StaleNotice title="Couldn’t load notification settings" onRetry={retry} />
        )}
        {state.data === undefined && state.status !== "loading" && (
          <ErrorState
            variant="compact"
            title="Couldn’t load notification settings"
            onRetry={retry}
          />
        )}
        {state.data && (
          <>
            <AlertSettings
              preferences={state.data}
              pending={update.isPending}
              onChange={save}
              onScheduleChange={(change) => saveSchedule(state.data!.schedule, change)}
            />
            <AlertAppearanceSettings
              preferences={state.data}
              pending={update.isPending}
              onChange={save}
            />
          </>
        )}
        {!isDesktop() && <PushSettings userId={userId} />}
        {organizationId && (
          <WorkspaceNotificationSettings userId={userId} organizationId={organizationId} />
        )}
      </div>
    </SettingsPanel>
  );
}

const pushDescriptions: Record<Exclude<PushState, "unavailable">, string> = {
  "needs-install":
    "To get alerts on iPhone or iPad, tap Share, then Add to Home Screen. Open Substrate from your Home Screen and turn this on.",
  blocked: "Your browser blocks notifications from Substrate. Allow them in your browser settings.",
  off: "Show alerts on this device, even when Substrate is closed. Your alert settings still apply.",
  on: "This device shows alerts, even when Substrate is closed. Your alert settings still apply.",
};

/** Push settings for this browser. Shows nothing where push cannot work. */
function PushSettings({ userId }: { userId: string }) {
  const push = useQuery(pushStateOptions(userId));
  const setPush = useSetPush(userId);
  const publicKey = push.data?.publicKey;
  const state = push.data?.state;
  if (!publicKey || !state || state === "unavailable") return null;
  return (
    <SettingsSection title="This device">
      <SettingsCard>
        <SettingsToggle
          label="Push notifications"
          id="notification-push"
          description={pushDescriptions[state]}
          checked={state === "on"}
          disabled={setPush.isPending || state === "needs-install" || state === "blocked"}
          onCheckedChange={(enabled) =>
            setPush.mutate(
              { enabled, publicKey },
              { onError: () => toast.error("We couldn’t change push notifications. Try again.") },
            )
          }
        />
      </SettingsCard>
    </SettingsSection>
  );
}

function WorkspaceNotificationSettings({
  userId,
  organizationId,
}: {
  userId: string;
  organizationId: string;
}) {
  const workspace = useQuery({
    ...workspaceNotificationPreferencesOptions(userId, organizationId),
    retryOnMount: false,
  });
  const update = useUpdateWorkspaceNotificationPreferences(userId, organizationId);
  const state = resourceState(workspace);
  const retry = () => void workspace.refetch();
  if (state.status === "loading") return <LoadingState label="Loading workspace settings" />;
  if (state.data === undefined)
    return (
      <ErrorState
        variant="compact"
        title="Couldn’t load workspace settings"
        onRetry={state.status === "unavailable" ? undefined : retry}
      />
    );
  return (
    <>
      {state.status === "stale" && (
        <StaleNotice title="Couldn’t load workspace settings" onRetry={retry} />
      )}
      <WorkspaceAlertSettings
        preferences={state.data}
        pending={update.isPending}
        onChange={(change) => update.mutate(change, { onError: settingError })}
      />
    </>
  );
}
