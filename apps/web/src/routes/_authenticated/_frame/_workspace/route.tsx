import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";

import { ConversationLinksProvider } from "@/components/links/conversation-links";
import { FirstAgentGate } from "@/components/onboarding/first-agent-gate";
import { WorkspaceLinkBoundary } from "@/components/workspace/workspace-link-boundary";
import { WorkspaceRecordSheet } from "@/components/workspace/workspace-record-sheet";
import { z } from "zod";

export const Route = createFileRoute("/_authenticated/_frame/_workspace")({
  component: WorkspaceLayout,
  validateSearch: z.object({
    workspaceId: z.string().min(1).max(200).optional(),
    contactId: z.uuid().optional(),
    interactionId: z.uuid().optional(),
    record: z.uuid().optional(),
  }),
  beforeLoad: ({ context, search }) => {
    if (!context.activeOrganization) throw redirect({ to: "/organizations" });
    const { organizationId } = context.activeOrganization;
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
  const { workspaceId, contactId, interactionId, record } = Route.useSearch({
    select: (search) => ({
      workspaceId: search.workspaceId,
      contactId: search.contactId,
      interactionId: search.interactionId,
      record: search.record,
    }),
  });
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
