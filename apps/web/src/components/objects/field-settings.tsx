import { organizationSettingsAccess } from "@substrate/contracts/auth/roles";
import type { FieldAvailabilityInput } from "@substrate/contracts/objects/availability";
import { fieldAvailabilityObject } from "@substrate/contracts/objects/fields";
import type { WorkspaceIdentity } from "@substrate/contracts/workspace";

import { useQuery } from "@tanstack/react-query";

import { useState } from "react";

import { FieldCatalog } from "./field-catalog";
import { fieldObjects } from "./field-labels";
import { SettingsCard, SettingsSelect } from "@/components/layout/settings";
import { useOrganizationApps } from "@/components/workspace/apps/organization-apps-context";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { currentOrganizationQueryOptions } from "@/queries/organizations/options";
import { useLoadedProject } from "@/queries/tasks/use-project";

export function WorkspaceFieldSettings({ organizationId, userId }: WorkspaceIdentity) {
  const apps = useOrganizationApps();
  const organization = useQuery({
    ...currentOrganizationQueryOptions(organizationId),
    refetchOnMount: false,
  });
  const [objectKey, select] = useState<FieldAvailabilityInput["objectKey"]>();
  const current = organization.data;
  if (
    organization.error ||
    current?.id !== organizationId ||
    !organizationSettingsAccess(current.role).allowed
  )
    return null;
  const options = fieldAvailabilityObject.options
    .filter(apps.entityEnabled)
    .map((value) => ({ value, label: fieldObjects[value] }));
  return (
    <SettingsCard
      title="Workspace fields"
      description="Primary fields identify records and stay available. This list also excludes fields that don’t support removal."
      divided
    >
      <SettingsSelect
        id="workspace-field-type"
        label="Record type"
        description={`Changes apply across “${current.name}”. Manage project-specific fields in project settings.`}
        value={objectKey ?? null}
        options={options}
        placeholder="Choose a record type"
        onChange={select}
      />
      {objectKey && apps.entityEnabled(objectKey) && (
        <FieldCatalog
          key={`${userId}:${objectKey}`}
          identity={{ userId, organizationId }}
          scope={{ objectKey }}
          scopeName={current.name}
        />
      )}
    </SettingsCard>
  );
}

export function ProjectFieldSettings({
  projectEntityId,
  dirty,
  disabled,
}: {
  projectEntityId: string;
  dirty: boolean;
  disabled: boolean;
}) {
  const identity = useWorkspaceScope();
  const { resource, capabilities } = useLoadedProject(identity.organizationId, projectEntityId);
  if (!capabilities.canManageAccess || resource.status !== "ready" || !resource.data) return null;
  const { project } = resource.data;
  return (
    <SettingsCard
      title="Project field availability"
      description={
        dirty
          ? "Save or discard your task configuration changes first."
          : `Changes apply only to tasks in “${project.name}” and take effect immediately.`
      }
      divided
    >
      {!dirty && !disabled && (
        <FieldCatalog
          key={`${identity.userId}:${projectEntityId}`}
          identity={identity}
          scope={{ objectKey: "task", projectEntityId }}
          scopeName={project.name}
        />
      )}
    </SettingsCard>
  );
}
