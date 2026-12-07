import { NameSetting } from "@/components/settings/name-setting";
import { PictureSettings } from "@/components/settings/picture-settings";
import { SettingsPage } from "@/components/settings/settings-page";
import { SettingsSection } from "@/components/ui/settings-list";
import {
  useFullOrganization,
  useOrganizationMutations,
} from "@/features/organizations/use-organization-settings";
import { ErrorState, LoadingRows } from "@/features/records/ui/states";
import { usePictureMutations } from "@/features/settings/pictures";
import { useWorkspace } from "@/features/workspace/context";

/** The name and logo everyone sees, as the web `OrganizationGeneral`. */
export function OrganizationGeneralSettings() {
  const workspace = useWorkspace();
  const organization = useFullOrganization(workspace);
  const { rename } = useOrganizationMutations(workspace);
  const pictures = usePictureMutations("organization-logo", workspace.organizationId);
  const data = organization.data;
  let body;
  if (organization.isPending) body = <LoadingRows rows={3} label="Loading organization name" />;
  else if (!data)
    body = (
      <ErrorState
        error={organization.error}
        noun="the organization name"
        onRetry={() => void organization.refetch()}
      />
    );
  else
    body = (
      <SettingsSection>
        <NameSetting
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
        <PictureSettings
          kind="organization-logo"
          title="Logo"
          description="Shown in the workspace switcher for everyone in it."
          value={data.logo}
          name={data.name}
          mutations={pictures}
        />
      </SettingsSection>
    );
  return (
    <SettingsPage
      title="General"
      description="The name and logo everyone in this organization sees."
    >
      {body}
    </SettingsPage>
  );
}
