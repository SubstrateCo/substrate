import { connectionInviteInput } from "@substrate/contracts/connections";

import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import type { Connections } from "@/api/connections";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { ErrorState } from "@/components/feedback/states/error-state";
import { StaleNotice } from "@/components/feedback/states/stale-notice";
import { NativeField } from "@/components/forms/native-form";
import { SettingsCard, SettingsRow, SettingsSection } from "@/components/layout/settings-section";
import { Button } from "@/components/ui/button";
import { resourceState } from "@/lib/resource-state";
import { useConnectionAction } from "@/queries/connections/mutations";
import { connectionOptions } from "@/queries/connections/options";
import { Globe } from "lucide-react";

type Confirmation = { kind: "disconnect" | "revoke"; id: string; name: string };

export function ConnectionSettings({ organizationId }: { organizationId: string }) {
  const query = useQuery(connectionOptions(organizationId));
  const action = useConnectionAction(organizationId);
  const invite = useStateDialog<boolean>();
  const confirm = useStateDialog<Confirmation>();
  const load = resourceState(query);
  const data = load.data;
  const blocked = load.status === "unavailable";
  if (blocked && invite.value) invite.close();
  if (blocked && confirm.value) confirm.close();
  return (
    <SettingsSection
      title="Connections"
      description="Connect organizations once. Channels are shared separately. A connection does not grant access to messages or records."
      actions={
        data?.admin && <Button onClick={() => invite.open(true)}>Connect organization</Button>
      }
    >
      <SettingsCard>
        {query.isPending && (
          <ContentNotice variant="compact" icon={Globe} title="Loading connections" />
        )}
        {query.error &&
          (!data ? (
            <ErrorState
              variant="compact"
              title="Couldn’t load connections"
              onRetry={blocked ? undefined : () => void query.refetch()}
            />
          ) : (
            <StaleNotice
              title="Connections may be out of date."
              onRetry={() => void query.refetch()}
            />
          ))}
        {data && <ConnectionRows data={data} onConfirm={confirm.open} pending={action.isPending} />}
      </SettingsCard>
      {invite.value && (
        <FormDialog
          title="Connect organization"
          description="Email a partner to connect your workspaces. An owner or admin on each side must approve. Nothing is shared automatically."
          saveLabel="Send connection invitation"
          pending={action.isPending}
          error={action.error}
          nativeValidation
          onClose={invite.close}
          onRestoreFocus={invite.restoreFocus}
          onSubmit={(form) =>
            action.mutate(
              { kind: "invite", email: connectionInviteInput.shape.email.parse(form.get("email")) },
              { onSuccess: invite.close },
            )
          }
        >
          <NativeField
            id="connection-email"
            name="email"
            label="Partner email"
            type="email"
            maxLength={320}
            required
            missingMessage="Enter your partner’s email address."
            autoFocus
          />
        </FormDialog>
      )}
      {confirm.value && (
        <ConfirmDialog
          title={
            confirm.value.kind === "disconnect"
              ? `Disconnect ${confirm.value.name}?`
              : `Revoke the invitation to ${confirm.value.name}?`
          }
          description={
            confirm.value.kind === "disconnect"
              ? "Partner access to shared conversations stops for both organizations. Pending sharing requests are revoked. Earlier messages stay. Reconnecting does not restore conversation access."
              : "This connection invitation will stop working."
          }
          confirmLabel={
            confirm.value.kind === "disconnect" ? "Disconnect organization" : "Revoke invitation"
          }
          destructive
          pending={action.isPending}
          error={action.error}
          onClose={confirm.close}
          onRestoreFocus={confirm.restoreFocus}
          onConfirm={() =>
            action.mutate(
              { kind: confirm.value!.kind, id: confirm.value!.id },
              { onSuccess: confirm.close },
            )
          }
        />
      )}
    </SettingsSection>
  );
}

function ConnectionRows({
  data,
  onConfirm,
  pending,
}: {
  data: Connections;
  onConfirm: (value: Confirmation) => void;
  pending: boolean;
}) {
  if (!data.connections.length && !data.invitations.length)
    return (
      <ContentNotice
        variant="compact"
        icon={Globe}
        title="No connections yet"
        description="Connect a partner organization to start sharing channels."
      />
    );
  return (
    <>
      {data.connections.map((connection) => (
        <SettingsRow
          key={connection.id}
          label={connection.name}
          description={connectionDescription(connection)}
          control={
            data.admin &&
            !connection.disconnectedAt && (
              <Button
                variant="destructive-ghost"
                disabled={pending}
                onClick={() =>
                  onConfirm({ kind: "disconnect", id: connection.id, name: connection.name })
                }
              >
                Disconnect
              </Button>
            )
          }
        />
      ))}
      {data.invitations.map((invitation) => (
        <SettingsRow
          key={invitation.id}
          label={invitation.incoming ? invitation.organizationName : invitation.email}
          description={invitationDescription(invitation)}
          control={
            invitation.incoming ? (
              <Button asChild variant="outline">
                <Link to="/accept-sharing/$invitationId" params={{ invitationId: invitation.id }}>
                  Review connection
                </Link>
              </Button>
            ) : (
              <Button
                variant="destructive-ghost"
                disabled={pending}
                onClick={() =>
                  onConfirm({ kind: "revoke", id: invitation.id, name: invitation.email })
                }
              >
                Revoke
              </Button>
            )
          }
        />
      ))}
    </>
  );
}

function connectionDescription(connection: Connections["connections"][number]) {
  if (connection.disconnectedAt) return "Disconnected";
  return "Connected";
}

function invitationDescription(invitation: Connections["invitations"][number]) {
  if (invitation.incoming) return "Connection request";
  if (invitation.deliveryAttempts >= 5 && !invitation.deliveredAt)
    return "Email could not be delivered. Revoke and send a new invitation.";
  return "Waiting for connection approval";
}
