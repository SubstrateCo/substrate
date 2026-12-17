import { DangerZoneCard } from "@/components/feedback/dialogs/danger-zone-card";
import { SettingsSection } from "@/components/layout/settings-section";
import { useDeleteOrganization } from "@/queries/organizations/mutations";

export function OrganizationDangerZone({ organizationId }: { organizationId: string }) {
  const remove = useDeleteOrganization(organizationId);
  return (
    <SettingsSection title="Danger zone">
      <DangerZoneCard
        title="Delete workspace"
        description="Permanently delete this workspace and its data for every member. Deletion starts immediately. There is no recovery period."
        confirmTitle="Delete this workspace?"
        confirmDescription="Deletion starts immediately. Every message, file, task and record in this workspace is permanently deleted for every member. There is no recovery period. This cannot be undone."
        pending={remove.isPending}
        error={remove.error}
        errorDescription="We couldn’t delete this workspace. Try again."
        onReset={() => remove.reset()}
        onConfirm={() => remove.mutate()}
      />
    </SettingsSection>
  );
}
