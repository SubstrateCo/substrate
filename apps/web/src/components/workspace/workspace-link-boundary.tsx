import { useQuery } from "@tanstack/react-query";

import { useContext, useEffect, useRef, type ReactNode } from "react";

import { PendingButton } from "@/components/feedback/actions/pending-button";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { PageBody } from "@/components/layout/page-layout";
import { PageHeader } from "@/components/layout/page-layout/page-header";
import { useMinWidth } from "@/hooks/media/use-media-query";
import { MeetingOrganizationContext } from "@/lib/meetings/meeting-organization-context";
import { organizationsQueryOptions } from "@/queries/organizations/options";
import { useActivateOrganization } from "@/queries/organizations/selection-mutations";

export function WorkspaceLinkBoundary({
  organizationId,
  workspaceId,
  children,
}: {
  organizationId: string;
  workspaceId?: string;
  children: ReactNode;
}) {
  if (!workspaceId || workspaceId === organizationId) return children;
  return <WorkspaceLinkSwitch key={workspaceId} workspaceId={workspaceId} />;
}

function WorkspaceLinkSwitch({ workspaceId }: { workspaceId: string }) {
  const change = useActivateOrganization(null);
  const desktop = useMinWidth("md");
  const meetingOrganizationId = useContext(MeetingOrganizationContext);
  const organizations = useQuery(organizationsQueryOptions());
  const member = organizations.data?.some((organization) => organization.id === workspaceId);
  const automatic = member && (!meetingOrganizationId || meetingOrganizationId === workspaceId);
  const attempted = useRef(false);
  const { mutate } = change;
  useEffect(() => {
    if (!automatic || attempted.current) return;
    attempted.current = true;
    mutate(workspaceId);
  }, [automatic, mutate, workspaceId]);

  if (organizations.isPending || change.isPending || (automatic && change.isIdle))
    return (
      <PageBody width="reading">
        <LoadingState label="Switching workspace…" variant="inline" />
      </PageBody>
    );
  return (
    <PageBody width="reading">
      <PageHeader
        title="This link belongs to another workspace"
        description={
          meetingOrganizationId && meetingOrganizationId !== workspaceId
            ? "Leave or close your meeting before switching workspaces."
            : "Switch workspaces to return to this page."
        }
      />
      <span className="inline-grid max-w-full min-w-0 grid-cols-1">
        <PendingButton
          pending={change.isPending}
          onClick={() => change.mutate(workspaceId)}
          size={desktop ? "default" : "sm-wrap"}
        >
          Switch workspace to open link
        </PendingButton>
      </span>
      <FormMessage
        error={change.error}
        errorDescription="This workspace is unavailable or you are not a member."
      />
    </PageBody>
  );
}
