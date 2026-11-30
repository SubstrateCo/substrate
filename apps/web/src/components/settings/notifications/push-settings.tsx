import { useQuery } from "@tanstack/react-query";

import { SettingsSection, SettingsToggle } from "@/components/layout/settings-section";
import type { PushState } from "@/lib/push/support";
import { pushStateOptions, useSetPush } from "@/queries/notifications/push";
import { toast } from "sonner";

const descriptions: Record<Exclude<PushState, "unavailable">, string> = {
  "needs-install":
    "To get alerts on iPhone or iPad, tap Share, then Add to Home Screen. Open Substrate from your Home Screen and turn this on.",
  blocked: "Your browser blocks notifications from Substrate. Allow them in your browser settings.",
  off: "Show alerts on this device, even when Substrate is closed. Your alert settings still apply.",
  on: "This device shows alerts, even when Substrate is closed. Your alert settings still apply.",
};

function PushSettingsSection({
  state,
  pending,
  onChange,
}: {
  state: Exclude<PushState, "unavailable">;
  pending: boolean;
  onChange: (enabled: boolean) => void;
}) {
  return (
    <SettingsSection title="This device">
      <div className="min-w-0 divide-y">
        <SettingsToggle
          label="Push notifications"
          id="notification-push"
          description={descriptions[state]}
          checked={state === "on"}
          disabled={pending || state === "needs-install" || state === "blocked"}
          onCheckedChange={onChange}
        />
      </div>
    </SettingsSection>
  );
}

/** Push settings for this browser. Shows nothing where push cannot work. */
export function PushSettings({ userId }: { userId: string }) {
  const push = useQuery(pushStateOptions(userId));
  const setPush = useSetPush(userId);
  const publicKey = push.data?.publicKey;
  const state = push.data?.state;
  if (!publicKey || !state || state === "unavailable") return null;
  return (
    <PushSettingsSection
      state={state}
      pending={setPush.isPending}
      onChange={(enabled) =>
        setPush.mutate(
          { enabled, publicKey },
          { onError: () => toast.error("We couldn’t change push notifications. Try again.") },
        )
      }
    />
  );
}
