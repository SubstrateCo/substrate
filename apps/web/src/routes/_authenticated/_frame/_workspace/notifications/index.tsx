import { createFileRoute } from "@tanstack/react-router";

import { NotificationList } from "@/components/notifications/notification-list";
import { z } from "zod";

export const Route = createFileRoute("/_authenticated/_frame/_workspace/notifications/")({
  validateSearch: z.object({ tab: z.enum(["focus", "updates", "zero"]).optional() }),
  component: InboxRoute,
});

function InboxRoute() {
  const { tab } = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <NotificationList
      tab={tab}
      onTabChange={(next) => void navigate({ search: (previous) => ({ ...previous, tab: next }) })}
    />
  );
}
