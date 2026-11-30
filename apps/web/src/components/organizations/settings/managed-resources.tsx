import type { ManagedResource, ResourceAction } from "@substrate/contracts/organizations/resources";
import { resourceActionLabels } from "@substrate/contracts/organizations/resources";

import { useQuery } from "@tanstack/react-query";

import { useRef } from "react";

import { ManagedResourcesView } from "./managed-resources-view";
import { ConfirmDialog } from "@/components/feedback/confirm-dialog";
import { useStateDialog } from "@/components/feedback/use-state-dialog";
import { SettingsPanel } from "@/components/layout/settings-page";
import { resourceState } from "@/lib/resource-state";
import { managedResourcesQueryOptions, useManageResource } from "@/queries/organizations/resources";
import { toast } from "sonner";

export function ManagedResources({ organizationId }: { organizationId: string }) {
  const list = useQuery(managedResourcesQueryOptions(organizationId));
  const manage = useManageResource(organizationId);
  const fallback = useRef<HTMLDivElement>(null);
  const dialog = useStateDialog<{ resource: ManagedResource; action: ResourceAction }>(fallback);
  const resource = resourceState(list);
  const target = resource.data?.find((row) => row.entityId === dialog.value?.resource.entityId);
  const action = dialog.value?.action;
  let description = "The resource becomes active again. Existing access stays unchanged.";
  if (action === "delete")
    description =
      "This removes the resource and its contained records from the workspace. Linked records keep their own access. You are not added as a member.";
  else if (action === "archive")
    description =
      "The resource moves to the archive. This does not give you access to its content.";
  if (action === "archive" && target?.type === "project")
    description =
      "The project and its tasks become read-only. Members keep their access. This does not give you access to its content.";
  return (
    <SettingsPanel
      title="Resources"
      description="Archive or delete workspace resources. Managing a resource does not give you access to its content."
    >
      <div ref={fallback} tabIndex={-1}>
        <ManagedResourcesView
          resource={resource}
          onRetry={() => void list.refetch()}
          onAction={(resource, action) => {
            manage.reset();
            dialog.open({ resource, action });
          }}
        />
      </div>
      {target && action && (
        <ConfirmDialog
          title={`${resourceActionLabels[action]} ${target.name}?`}
          description={description}
          confirmLabel={resourceActionLabels[action]}
          destructive={action === "delete"}
          pending={manage.isPending}
          error={manage.error}
          onClose={dialog.close}
          onRestoreFocus={dialog.restoreFocus}
          onConfirm={() =>
            manage.mutate(
              { resource: target, action },
              {
                onSuccess: () => {
                  toast.success("Resource updated");
                  dialog.close();
                },
              },
            )
          }
        />
      )}
    </SettingsPanel>
  );
}
