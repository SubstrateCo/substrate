import { collaborationTabs } from "@substrate/contracts/messaging/collaboration";

import { createFileRoute } from "@tanstack/react-router";

import { SharingSettings } from "@/components/messaging/sharing/sharing-settings";
import { z } from "zod";

export const Route = createFileRoute("/_authenticated/_frame/settings/organization/sharing")({
  validateSearch: z.object({ collaborationTab: z.enum(collaborationTabs).optional() }),
  component: Section,
});

function Section() {
  const { organizationSettings } = Route.useRouteContext();
  const { collaborationTab } = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <SharingSettings
      organizationId={organizationSettings.organizationId}
      tab={collaborationTab ?? "connections"}
      onTabChange={(tab) =>
        void navigate({
          search: (previous) => ({
            ...previous,
            collaborationTab: tab === "connections" ? undefined : tab,
          }),
        })
      }
    />
  );
}
