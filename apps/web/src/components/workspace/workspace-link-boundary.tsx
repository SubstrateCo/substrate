import type { ReactNode } from "react";

import { PendingButton } from "@/components/feedback/actions/pending-button";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { PageBody } from "@/components/layout/page-layout";
import { PageHeader } from "@/components/layout/page-layout/page-header";
import { useMinWidth } from "@/hooks/media/use-media-query";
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
  const change = useActivateOrganization(null);
  const desktop = useMinWidth("md");
  if (!workspaceId || workspaceId === organizationId) return children;
  return (
    <PageBody width="reading">
      <PageHeader
        title="This link belongs to another workspace"
        description="Switch to that workspace to open it. You must be a member."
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
