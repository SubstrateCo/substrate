import { useQuery } from "@tanstack/react-query";

import { useId, useState } from "react";

import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { SettingsDetail, SettingsToggle } from "@/components/layout/settings-section";
import { currentOrganizationQueryOptions } from "@/queries/organizations/options";
import {
  presencePreferencesOptions,
  useUpdatePresencePreferences,
} from "@/queries/presence/preferences";

export function PresenceSettings({ organizationId }: { organizationId: string }) {
  const organization = useQuery(currentOrganizationQueryOptions(organizationId));
  const preferences = useQuery(presencePreferencesOptions(organizationId));
  const update = useUpdatePresencePreferences(organizationId);
  const sharingId = useId();
  const partnerId = useId();
  const [confirmPartner, setConfirmPartner] = useState(false);
  const data = preferences.data;
  return (
    <SettingsDetail title="Presence" description={organization.data?.name}>
      {data ? (
        <>
          <SettingsToggle
            id={sharingId}
            label="Share presence"
            checked={data.sharing}
            disabled={update.isPending}
            onCheckedChange={(sharing) => update.mutate({ sharing })}
          />
          <SettingsToggle
            id={partnerId}
            label="With channel partners"
            checked={data.partnerSharing}
            disabled={update.isPending || !data.sharing}
            onCheckedChange={(partnerSharing) =>
              partnerSharing ? setConfirmPartner(true) : update.mutate({ partnerSharing })
            }
          />
        </>
      ) : (
        <p role="status" className="text-sm text-muted-foreground">
          {preferences.isError ? "Presence settings unavailable." : "Loading presence…"}
        </p>
      )}
      <FormMessage error={update.error} errorDescription="Could not save presence settings." />
      {confirmPartner && (
        <ConfirmDialog
          title="Share presence with channel partners?"
          description="People in other workspaces can see your presence while they share a channel with you."
          confirmLabel="Share presence"
          pending={update.isPending}
          error={update.error}
          onClose={() => setConfirmPartner(false)}
          onConfirm={() =>
            update.mutate(
              { partnerSharing: true },
              {
                onSuccess: () => setConfirmPartner(false),
              },
            )
          }
        />
      )}
    </SettingsDetail>
  );
}
