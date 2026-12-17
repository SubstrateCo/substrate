import { useQuery } from "@tanstack/react-query";

import { OrganizationDangerZone } from "./organization-danger-zone";
import { ErrorState } from "@/components/feedback/states/error-state";
import { SettingsPanel } from "@/components/layout/settings-page";
import { SettingsCard, SettingsDetail } from "@/components/layout/settings-section";
import { NameSettingsCard } from "@/components/settings/name-settings-card";
import { PictureSettings } from "@/components/settings/profile/picture-settings";
import { Skeleton } from "@/components/ui/skeleton";
import { pictureMutationProps } from "@/components/upload/picture-mutation-props";
import { resourceState } from "@/lib/resource-state";
import { usePictureMutations } from "@/queries/files/mutations";
import { useOrganizationMutations } from "@/queries/organizations/mutations";
import { organizationQueryOptions } from "@/queries/organizations/options";

export function OrganizationGeneral({
  organizationId,
  isOwner,
}: {
  organizationId: string;
  isOwner: boolean;
}) {
  const organization = useQuery(organizationQueryOptions(organizationId));
  const { rename } = useOrganizationMutations(organizationId);
  const resource = resourceState(organization);
  const pictureMutations = usePictureMutations({ kind: "organization-logo", organizationId });
  return (
    <SettingsPanel
      title="General"
      description="The name and logo everyone in this organization sees."
    >
      <SettingsCard>
        <div className="min-w-0 divide-y">
          {organization.data ? (
            <NameSettingsCard
              id="organization-name"
              title="Name"
              description="Usually your company or team name."
              label="Organization name"
              missingMessage="Enter an organization name."
              value={organization.data.name}
              pending={rename.isPending}
              error={rename.error}
              errorDescription="We couldn’t rename the organization. Please try again."
              onSave={(name, onSaved) => {
                rename.reset();
                rename.mutate(name, { onSuccess: onSaved });
              }}
            />
          ) : (
            <SettingsDetail title="Name" description="Usually your company or team name.">
              {organization.isPending ? (
                <div role="status" aria-label="Loading organization name" className="max-w-xl">
                  <div className="h-8 w-full">
                    <Skeleton />
                  </div>
                </div>
              ) : (
                <ErrorState
                  variant="compact"
                  title="Couldn’t load the organization name"
                  onRetry={() => void organization.refetch()}
                />
              )}
            </SettingsDetail>
          )}
          <PictureSettings
            layout="row"
            state={resource.status}
            title="Logo"
            description="Shown in the workspace switcher for everyone in it."
            kind="organization-logo"
            value={resource.data?.logo}
            name={resource.data?.name}
            onRetry={() => void organization.refetch()}
            {...pictureMutationProps(pictureMutations)}
          />
        </div>
      </SettingsCard>
      {isOwner && <OrganizationDangerZone organizationId={organizationId} />}
    </SettingsPanel>
  );
}
