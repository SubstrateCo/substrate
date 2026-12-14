import { createFileRoute } from "@tanstack/react-router";

import { ShareIntake } from "@/components/sharing/share-intake";
import { z } from "zod";

export const Route = createFileRoute("/_authenticated/_standalone/share/$draftId")({
  component: ShareRoute,
  validateSearch: z.object({
    workspaceId: z.string().min(1).max(200).optional(),
    conversationId: z.uuid().optional(),
  }),
});

function ShareRoute() {
  const { draftId } = Route.useParams();
  const { session } = Route.useRouteContext();
  const { workspaceId, conversationId } = Route.useSearch();
  return (
    <ShareIntake
      draftId={draftId}
      userId={session.user.id}
      email={session.user.email}
      activeOrganizationId={session.session.activeOrganizationId}
      initialSelection={{ organizationId: workspaceId, conversationId }}
    />
  );
}
