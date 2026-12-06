import { useQuery } from "@tanstack/react-query";

import { useState, type ReactNode } from "react";

import { ConnectOrganizationDialog } from "@/components/connections/connection-dialogs";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { ErrorState } from "@/components/feedback/states/error-state";
import { OptionSelect } from "@/components/forms/option-select";
import { AccessSheet, AccessSheetBody } from "@/components/records/management/access-sheet";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { useConnectionAction } from "@/queries/connections/mutations";
import { connectionOptions } from "@/queries/connections/options";
import { toast } from "sonner";

type SharingDialogProps = {
  title: string;
  pending: boolean;
  error?: Error | null;
  onClose: () => void;
  onRestoreFocus?: () => void;
  children: ReactNode;
};

/**
 * The host shares a channel with a connected organization in one step. A partner admin only
 * reviews and ends their own organization's access, so their dialog has no form.
 */
export function ConversationSharingForm({
  organizationId,
  host,
  available,
  sharedWith,
  onShare,
  ...dialog
}: SharingDialogProps & {
  organizationId: string;
  host: boolean;
  available: boolean;
  /** Organizations the channel is already shared with. */
  sharedWith: string[];
  onShare: (partnerOrganizationId: string, onSuccess: () => void) => void;
}) {
  if (!host) return <SharingDetailsDialog {...dialog} />;
  return (
    <ShareChannelDialog
      {...dialog}
      organizationId={organizationId}
      available={available}
      sharedWith={sharedWith}
      onShare={onShare}
    />
  );
}

function ShareChannelDialog({
  organizationId,
  available,
  sharedWith,
  onShare,
  title,
  pending,
  error,
  onClose,
  onRestoreFocus,
  children,
}: SharingDialogProps & {
  organizationId: string;
  available: boolean;
  sharedWith: string[];
  onShare: (partnerOrganizationId: string, onSuccess: () => void) => void;
}) {
  const connections = useQuery(connectionOptions(organizationId));
  const [selected, setSelected] = useState("");
  const [connecting, setConnecting] = useState(false);
  const partners = (connections.data?.connections ?? []).filter(
    (connection) =>
      connection.approval === "active" &&
      !connection.disconnectedAt &&
      !sharedWith.includes(connection.partnerOrganizationId),
  );
  const data = connections.error ? undefined : connections.data;
  const noPartners = !!data && !partners.length;
  return (
    <>
      <AccessSheet
        title={title}
        description="Share this channel with a connected organization. Its members can use it right away."
        pending={pending}
        onClose={onClose}
        onRestoreFocus={onRestoreFocus}
      >
        <AccessSheetBody>
          {available && (
            <div className="grid gap-2">
              {connections.error && (
                <ErrorState
                  variant="compact"
                  title="Couldn’t load connections"
                  onRetry={() => void connections.refetch()}
                />
              )}
              {data && noPartners && (
                <NoPartners
                  admin={data.admin}
                  connected={data.connections.length > 0}
                  onConnect={() => setConnecting(true)}
                />
              )}
              {!connections.error && !noPartners && (
                <form
                  className="flex flex-wrap items-end gap-3"
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (selected && !pending) onShare(selected, () => setSelected(""));
                  }}
                >
                  <Field className="min-w-0 flex-1 basis-48">
                    <FieldLabel htmlFor="sharing-partner">Organization</FieldLabel>
                    <OptionSelect
                      value={selected}
                      onChange={setSelected}
                      options={partners.map((partner) => ({
                        value: partner.partnerOrganizationId,
                        label: partner.name,
                      }))}
                      trigger={{ id: "sharing-partner", className: "w-full" }}
                      placeholder={
                        connections.isPending ? "Loading organizations" : "Choose an organization"
                      }
                      disabled={pending || connections.isPending}
                    />
                  </Field>
                  <PendingButton type="submit" pending={pending} disabled={!selected}>
                    Share
                  </PendingButton>
                </form>
              )}
              <FormMessage
                error={error}
                errorDescription="We couldn’t share this channel. Try again."
              />
            </div>
          )}
          {children}
        </AccessSheetBody>
      </AccessSheet>
      {connecting && (
        <ConnectFromSharing organizationId={organizationId} onClose={() => setConnecting(false)} />
      )}
    </>
  );
}

function NoPartners({
  admin,
  connected,
  onConnect,
}: {
  admin: boolean;
  connected: boolean;
  onConnect: () => void;
}) {
  const message = connected
    ? "This channel is shared with every connected organization."
    : "Your workspace isn’t connected to another organization yet.";
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm text-muted-foreground">
        {message}
        {!admin && " An owner or admin can connect one in Settings."}
      </p>
      {admin && (
        <Button type="button" variant="outline" onClick={onConnect}>
          Connect an organization
        </Button>
      )}
    </div>
  );
}

function ConnectFromSharing({
  organizationId,
  onClose,
}: {
  organizationId: string;
  onClose: () => void;
}) {
  const action = useConnectionAction(organizationId);
  return (
    <ConnectOrganizationDialog
      pending={action.isPending}
      error={action.error}
      onClose={onClose}
      onRestoreFocus={() => {}}
      onInvite={(email) =>
        action.mutate(
          { kind: "invite", email },
          {
            onSuccess: () => {
              toast.success("Invitation sent. Share the channel after they accept.");
              onClose();
            },
          },
        )
      }
    />
  );
}

function SharingDetailsDialog({
  title,
  pending,
  error,
  onClose,
  onRestoreFocus,
  children,
}: SharingDialogProps) {
  return (
    <AccessSheet
      title={title}
      description="This channel is shared with your organization. You can remove your people or stop sharing it with your organization."
      pending={pending}
      onClose={onClose}
      onRestoreFocus={onRestoreFocus}
    >
      <AccessSheetBody>
        {children}
        <FormMessage error={error} />
      </AccessSheetBody>
    </AccessSheet>
  );
}
