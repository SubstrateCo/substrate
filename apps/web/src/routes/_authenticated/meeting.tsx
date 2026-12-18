import { meetingDurationMinutes } from "@substrate/contracts/meetings";

import { createFileRoute, redirect } from "@tanstack/react-router";

import { ConversationLinksProvider } from "@/components/links/conversation-links";
import { MeetingWindow } from "@/components/meetings/window/meeting-window";
import { ComposerDraftProvider } from "@/components/messaging/composer/composer-drafts";
import { RealtimeConnection } from "@/components/realtime/realtime-connection";
import { OrganizationAppsProvider } from "@/components/workspace/apps/organization-apps";
import { WorkspaceLinkBoundary } from "@/components/workspace/workspace-link-boundary";
import { WorkspaceRecordSheet } from "@/components/workspace/workspace-record-sheet";
import { WorkspaceScopeContext } from "@/components/workspace/workspace-scope-context";
import { loadActiveOrganization, preloadOrganizationApps } from "@/routes/-app-window-shell";
import { z } from "zod";

/** The meeting window. A workspace window opens it; it never shows the workspace frame. */
export const Route = createFileRoute("/_authenticated/meeting")({
  component: MeetingRoute,
  validateSearch: z.object({
    workspaceId: z.string().min(1).max(200).optional(),
    contactId: z.uuid().optional(),
    interactionId: z.uuid().optional(),
    record: z.uuid().optional(),
    conversationId: z.uuid(),
    threadId: z.uuid().optional(),
    callId: z.uuid().optional(),
    ringId: z.uuid().optional(),
    durationMinutes: z.preprocess(
      (value) => (value === undefined ? undefined : Number(value)),
      meetingDurationMinutes.optional(),
    ),
  }),
  beforeLoad: async ({ context, search }) => {
    const activeOrganization = await loadActiveOrganization(context.queryClient, context.session);
    if (!activeOrganization) throw redirect({ to: "/organizations" });
    const { organizationId } = activeOrganization;
    if (!search.workspaceId)
      throw redirect({
        to: ".",
        search: (previous) => ({ ...previous, workspaceId: organizationId }),
        hash: true,
        replace: true,
        resetScroll: false,
      });
    return { activeOrganization, organizationId, userId: context.session.user.id };
  },
  loader: async ({ context }) => preloadOrganizationApps(context.queryClient, context.session),
});

function MeetingRoute() {
  const { session, organizationId, userId } = Route.useRouteContext();
  const {
    workspaceId,
    contactId,
    interactionId,
    record,
    conversationId,
    threadId,
    callId,
    durationMinutes,
    ringId,
  } = Route.useSearch();
  return (
    <RealtimeConnection userId={userId} organizationId={organizationId} relayed>
      <ComposerDraftProvider
        key={`${session.session.id}:${userId}:${organizationId}`}
        organizationId={organizationId}
      >
        <OrganizationAppsProvider
          key={organizationId}
          userId={userId}
          organizationId={organizationId}
        >
          <WorkspaceScopeContext value={{ organizationId, userId }}>
            <WorkspaceLinkBoundary organizationId={organizationId} workspaceId={workspaceId}>
              <ConversationLinksProvider key={organizationId}>
                <WorkspaceRecordSheet
                  contactId={contactId}
                  interactionId={interactionId}
                  recordId={record}
                >
                  <MeetingWindow
                    key={`${organizationId}:${conversationId}:${threadId ?? ""}`}
                    userId={userId}
                    organizationId={organizationId}
                    conversationId={conversationId}
                    threadId={threadId}
                    callId={callId}
                    ringId={ringId}
                    durationMinutes={durationMinutes}
                  />
                </WorkspaceRecordSheet>
              </ConversationLinksProvider>
            </WorkspaceLinkBoundary>
          </WorkspaceScopeContext>
        </OrganizationAppsProvider>
      </ComposerDraftProvider>
    </RealtimeConnection>
  );
}
