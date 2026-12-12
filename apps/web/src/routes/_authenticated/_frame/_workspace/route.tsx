import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";

import { ConversationLinksProvider } from "@/components/links/conversation-links";
import { FirstAgentGate } from "@/components/onboarding/first-agent-gate";
import { WorkspaceLinkBoundary } from "@/components/workspace/workspace-link-boundary";
import { WorkspaceRecordSheet } from "@/components/workspace/workspace-record-sheet";
import { requireActiveOrganization } from "@/route-guards/organizations";
import { z } from "zod";

export const Route = createFileRoute("/_authenticated/_frame/_workspace")({
  component: WorkspaceLayout,
  validateSearch: z.object({
    workspaceId: z.string().min(1).max(200).optional(),
    contactId: z.uuid().optional(),
    interactionId: z.uuid().optional(),
    record: z.uuid().optional(),
  }),
  beforeLoad: async ({ context, search }) => {
    const { organizationId } = await requireActiveOrganization(
      context.queryClient,
      context.session.session.activeOrganizationId,
      { userId: context.session.user.id },
    );
    if (!search.workspaceId)
      throw redirect({
        to: ".",
        search: (previous) => ({ ...previous, workspaceId: organizationId }),
        hash: true,
        replace: true,
        resetScroll: false,
      });
    return { organizationId, userId: context.session.user.id };
  },
});

function WorkspaceLayout() {
  const { organizationId } = Route.useRouteContext();
  const { workspaceId, contactId, interactionId, record } = Route.useSearch();
  return (
    <WorkspaceLinkBoundary organizationId={organizationId} workspaceId={workspaceId}>
      <FirstAgentGate>
        <ConversationLinksProvider key={organizationId}>
          <WorkspaceRecordSheet
            contactId={contactId}
            interactionId={interactionId}
            recordId={record}
          >
            <Outlet />
          </WorkspaceRecordSheet>
        </ConversationLinksProvider>
      </FirstAgentGate>
    </WorkspaceLinkBoundary>
  );
}
