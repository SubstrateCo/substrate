import type { NotificationSchedule } from "@substrate/contracts/notifications/preferences";
import { changedSchedule } from "@substrate/contracts/notifications/schedule";

import { useQuery } from "@tanstack/react-query";

import { ScrollView } from "react-native";

import {
  AlertSettings,
  AppearanceSettings,
  PushSettings,
  WorkspaceAlertSettings,
} from "./notification-sections";
import { authClient } from "@/api/auth-client";
import {
  notificationSettingsQueries,
  useSetPush,
  useUpdateAccountNotifications,
  useUpdateWorkspaceNotifications,
} from "@/features/notifications/preferences";
import type { AccountChange, WorkspaceChange } from "@/features/notifications/requests";
import { ErrorState, LoadingRows } from "@/features/records/ui/states";
import { useWorkspace } from "@/features/workspace/context";
import { openPushSettings } from "@/lib/notifications/push";
import { captureToast } from "@/lib/toast";

const settingError = () => captureToast().error("We couldn't change this setting. Try again.");

/**
 * The account's notification settings, this device's push, and this workspace's alerts, as the web
 * settings page shows them on a phone. It scrolls itself; the settings screen gives it a header.
 */
export function NotificationSettings() {
  const { userId, organizationId } = useWorkspace();
  const scope = { userId, organizationId };
  const sessionId = authClient.useSession().data?.session.id ?? "";
  const account = useQuery(notificationSettingsQueries.account(userId));
  const workspace = useQuery(notificationSettingsQueries.workspace(scope));
  const push = useQuery(notificationSettingsQueries.push(userId));
  const updateAccount = useUpdateAccountNotifications(userId);
  const updateWorkspace = useUpdateWorkspaceNotifications(scope);
  const setPush = useSetPush(userId, sessionId);
  const save = (change: AccountChange) => updateAccount.mutate(change, { onError: settingError });
  const saveSchedule = (
    current: NotificationSchedule | null,
    change: Partial<Omit<NotificationSchedule, "timeZone">>,
  ) =>
    save({
      schedule: changedSchedule(current, change, Intl.DateTimeFormat().resolvedOptions().timeZone),
    });
  return (
    <ScrollView className="flex-1" contentContainerClassName="gap-6 px-4 py-6">
      {account.isPending ? <LoadingRows rows={4} label="Loading notification settings" /> : null}
      {account.error && !account.data ? (
        <ErrorState
          compact
          error={account.error}
          noun="notification settings"
          onRetry={() => void account.refetch()}
        />
      ) : null}
      {account.data ? (
        <AlertSettings
          preferences={account.data}
          pending={updateAccount.isPending}
          onChange={save}
          onScheduleChange={(change) => saveSchedule(account.data.schedule, change)}
        />
      ) : null}
      {account.data ? (
        <AppearanceSettings
          preferences={account.data}
          pending={updateAccount.isPending}
          onChange={save}
        />
      ) : null}
      <PushSettings
        status={push.data}
        pending={setPush.isPending || !sessionId}
        onOpenSettings={openPushSettings}
        onChange={(enabled) =>
          setPush.mutate(enabled, {
            onError: () =>
              captureToast().error("We couldn't change push notifications. Try again."),
          })
        }
      />
      {workspace.isPending ? <LoadingRows rows={3} label="Loading workspace settings" /> : null}
      {workspace.error && !workspace.data ? (
        <ErrorState
          compact
          error={workspace.error}
          noun="workspace settings"
          onRetry={() => void workspace.refetch()}
        />
      ) : null}
      {workspace.data ? (
        <WorkspaceAlertSettings
          preferences={workspace.data}
          pending={updateWorkspace.isPending}
          onChange={(change: WorkspaceChange) =>
            updateWorkspace.mutate(change, { onError: settingError })
          }
        />
      ) : null}
    </ScrollView>
  );
}
