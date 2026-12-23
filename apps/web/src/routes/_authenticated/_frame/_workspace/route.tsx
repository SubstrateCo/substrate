import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";

import { ConversationLinksProvider } from "@/components/links/conversation-links";
import { FirstAgentGate } from "@/components/onboarding/first-agent-gate";
import { WorkspaceLinkBoundary } from "@/components/workspace/workspace-link-boundary";
import { WorkspaceRecordSheet } from "@/components/workspace/workspace-record-sheet";
import { pick, redirectToWorkspace, workspaceSearch } from "@/routes/-helpers";

export const Route = createFileRoute("/_authenticated/_frame/_workspace")({
  component: WorkspaceLayout,
  validateSearch: workspaceSearch,
  beforeLoad: ({ context, search }) => {
    if (!context.activeOrganization) throw redirect({ to: "/organizations" });
    const { organizationId } = context.activeOrganization;
    if (!search.workspaceId) redirectToWorkspace(organizationId);
    return { organizationId, userId: context.session.user.id };
  },
});

function WorkspaceLayout() {
  const { organizationId } = Route.useRouteContext();
  const { workspaceId, contactId, interactionId, record } = Route.useSearch({
    select: (s) => pick(s, ["workspaceId", "contactId", "interactionId", "record"]),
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
