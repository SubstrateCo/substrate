import { useQuery } from "@tanstack/react-query";

import { ErrorState } from "@/components/feedback/states/error-state";
import { SettingsPanel } from "@/components/layout/settings-page";
import { SettingsCard, SettingsDetail } from "@/components/layout/settings-section";
import { OrganizationPicture } from "@/components/organizations/settings/organization-picture";
import { NameSettingsCard } from "@/components/settings/name-settings-card";
import { Field, FieldLabel } from "@/components/ui/field";
import { Skeleton } from "@/components/ui/skeleton";
import { useOrganizationMutations } from "@/queries/organizations/mutations";
import { organizationQueryOptions } from "@/queries/organizations/options";

export function OrganizationGeneral({ organizationId }: { organizationId: string }) {
  const organization = useQuery(organizationQueryOptions(organizationId));
  const { rename } = useOrganizationMutations(organizationId);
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
                  <Field aria-hidden="true">
                    <FieldLabel>Organization name</FieldLabel>
                    <Skeleton className="h-8 w-full" />
                  </Field>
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
          <OrganizationPicture organizationId={organizationId} />
        </div>
      </SettingsCard>
    </SettingsPanel>
  );
}
