import { useQuery } from "@tanstack/react-query";

import { OrganizationDangerZone } from "./organization-danger-zone";
import { ResourceBoundary } from "@/components/feedback/states/resource-boundary";
import { SettingsCard, SettingsDetail, SettingsPanel } from "@/components/layout/settings";
import { WorkspaceFieldSettings } from "@/components/objects/field-settings";
import { NameSettingsCard } from "@/components/settings/name-settings-card";
import { PictureSettings } from "@/components/settings/profile/picture-settings";
import { pictureMutationProps } from "@/components/upload/picture-mutation-props";
import { resourceState } from "@/lib/resource-state";
import { usePictureMutations } from "@/queries/files/mutations";
import { useOrganizationMutations } from "@/queries/organizations/mutations";
import { organizationQueryOptions } from "@/queries/organizations/options";

export function OrganizationGeneral({
  organizationId,
  userId,
  isOwner,
}: {
  organizationId: string;
  userId: string;
  isOwner: boolean;
}) {
  const organization = useQuery(organizationQueryOptions(organizationId));
  const { rename } = useOrganizationMutations(organizationId);
  const resource = resourceState(organization);
  const pictureMutations = usePictureMutations({ kind: "organization-logo", organizationId });
  const retry = () => void organization.refetch();
  return (
    <SettingsPanel title="General">
      <SettingsCard divided>
        <ResourceBoundary
          state={resource}
          name="organization name"
          variant="compact"
          onRetry={retry}
          loading={
            <SettingsDetail title="Name" description="Usually your company or team name.">
              <div role="status" aria-label="Loading organization name" className="h-8 max-w-xl" />
            </SettingsDetail>
          }
        >
          {(data) => (
            <NameSettingsCard
              id="organization-name"
              title="Name"
              description="Usually your company or team name."
              label="Organization name"
              missingMessage="Enter an organization name."
              value={data.name}
              pending={rename.isPending}
              error={rename.error}
              errorDescription="We couldn’t rename the organization. Please try again."
              onSave={(name, onSaved) => {
                rename.reset();
                rename.mutate(name, { onSuccess: onSaved });
              }}
            />
          )}
        </ResourceBoundary>
        <PictureSettings
          layout="row"
          state={resource.status}
          title="Logo"
          description="Shown in the workspace switcher for everyone in it."
          kind="organization-logo"
          value={resource.data?.logo}
          name={resource.data?.name}
          onRetry={retry}
          {...pictureMutationProps(pictureMutations)}
        />
      </SettingsCard>
      <WorkspaceFieldSettings
        key={organizationId}
        organizationId={organizationId}
        userId={userId}
      />
      {isOwner && <OrganizationDangerZone organizationId={organizationId} />}
    </SettingsPanel>
  );
}
