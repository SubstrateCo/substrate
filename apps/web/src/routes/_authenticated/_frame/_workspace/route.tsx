import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";

import { ConversationLinksProvider } from "@/components/links/conversation-links";
import { FirstAgentGate } from "@/components/onboarding/first-agent-gate";
import { WorkspaceLinkBoundary } from "@/components/workspace/workspace-link-boundary";
import { WorkspaceRecordSheet } from "@/components/workspace/workspace-record-sheet";
import { WorkspaceScopeContext } from "@/components/workspace/workspace-scope-context";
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
  const { organizationId, userId } = Route.useRouteContext();
  const { workspaceId, contactId, record } = Route.useSearch({
    select: (s) => pick(s, ["workspaceId", "contactId", "record"]),
  });
  return (
    <WorkspaceScopeContext value={{ organizationId, userId }}>
      <WorkspaceLinkBoundary organizationId={organizationId} workspaceId={workspaceId}>
        <FirstAgentGate>
          <ConversationLinksProvider key={organizationId}>
            <WorkspaceRecordSheet contactId={contactId} recordId={record}>
              <Outlet />
            </WorkspaceRecordSheet>
          </ConversationLinksProvider>
        </FirstAgentGate>
      </WorkspaceLinkBoundary>
    </WorkspaceScopeContext>
  );
}
