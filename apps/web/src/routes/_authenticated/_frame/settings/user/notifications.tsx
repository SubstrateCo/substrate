import { createFileRoute } from "@tanstack/react-router";

import { NotificationSettings } from "@/components/settings/notifications/notification-settings";
import { isDesktop } from "@/lib/desktop/bridges";
import {
  accountNotificationPreferencesOptions,
  workspaceNotificationPreferencesOptions,
} from "@/queries/notifications/preferences";
import { pushStateOptions } from "@/queries/notifications/push";

export const Route = createFileRoute("/_authenticated/_frame/settings/user/notifications")({
  loader: async ({ context }) => {
    const { user, session } = context.session;
    // These sections share one layout. Resolve their initial shapes before showing controls.
    // Failed queries stay in the cache for each section's own error and retry view.
    await Promise.allSettled([
      context.queryClient.query(accountNotificationPreferencesOptions(user.id)),
      ...(session.activeOrganizationId
        ? [
            context.queryClient.query(
              workspaceNotificationPreferencesOptions(user.id, session.activeOrganizationId),
            ),
          ]
        : []),
      ...(!isDesktop() ? [context.queryClient.query(pushStateOptions(user.id))] : []),
    ]);
  },
  component: NotificationsRoute,
});

function NotificationsRoute() {
  const { session } = Route.useRouteContext();
  const organizationId = session.session.activeOrganizationId ?? null;
  return (
    <NotificationSettings
      key={organizationId}
      userId={session.user.id}
      organizationId={organizationId}
    />
  );
}
