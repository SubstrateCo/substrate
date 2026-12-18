import type { AccountNotificationPreferences } from "@substrate/contracts/notifications/preferences";

import { useQuery } from "@tanstack/react-query";

import {
  AlertAppearanceSettings,
  AlertSettings,
  WorkspaceAlertSettings,
} from "./notification-sections";
import { ResourceBoundary } from "@/components/feedback/states/resource-boundary";
import {
  SettingsPanel,
  SettingsCard,
  SettingsSection,
  SettingsToggle,
} from "@/components/layout/settings";
import { isDesktop } from "@/lib/desktop/bridges";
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
  return (
    <SettingsPanel title="Notifications">
      <ResourceBoundary
        state={state}
        name="notification settings"
        variant="compact"
        onRetry={() => void account.refetch()}
      >
        {(preferences) => (
          <>
            <AlertSettings preferences={preferences} pending={update.isPending} onChange={save} />
            <AlertAppearanceSettings
              preferences={preferences}
              pending={update.isPending}
              onChange={save}
            />
          </>
        )}
      </ResourceBoundary>
      {!isDesktop() && <PushSettings userId={userId} />}
      {organizationId && (
        <WorkspaceNotificationSettings userId={userId} organizationId={organizationId} />
      )}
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
  return (
    <ResourceBoundary
      state={state}
      name="workspace settings"
      variant="compact"
      onRetry={() => void workspace.refetch()}
    >
      {(preferences) => (
        <WorkspaceAlertSettings
          preferences={preferences}
          pending={update.isPending}
          onChange={(change) => update.mutate(change, { onError: settingError })}
        />
      )}
    </ResourceBoundary>
  );
}
