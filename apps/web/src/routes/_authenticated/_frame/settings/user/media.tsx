import { createFileRoute } from "@tanstack/react-router";

import { MediaSettings } from "@/components/media-settings/media-settings";

export const Route = createFileRoute("/_authenticated/_frame/settings/user/media")({
  component: MediaSettingsRoute,
});

function MediaSettingsRoute() {
  const { session } = Route.useRouteContext();
  return <MediaSettings key={session.user.id} userId={session.user.id} />;
}
