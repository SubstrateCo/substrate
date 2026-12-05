import { useQuery } from "@tanstack/react-query";

import { useState, type ReactNode } from "react";

import { ConnectOrganizationDialog } from "@/components/connections/connection-dialogs";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { modalDialogProps } from "@/components/feedback/dialogs/modal-dialog";
import { ErrorState } from "@/components/feedback/states/error-state";
import { OptionSelect } from "@/components/forms/option-select";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Separator } from "@/components/ui/separator";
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
      <FormDialog
        title={title}
        description="Share this channel with a connected organization. Its members can use it right away."
        saveLabel="Share"
        pending={pending}
        disabled={!available || !selected}
        error={error}
        errorDescription="We couldn’t share this channel. Try again."
        onClose={onClose}
        onRestoreFocus={onRestoreFocus}
        onSubmit={() => onShare(selected, () => setSelected(""))}
      >
        {available && (
          <>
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
              <Field>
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
            )}
            <Separator />
          </>
        )}
        {children}
      </FormDialog>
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
  const modal = modalDialogProps({ pending, onClose, onRestoreFocus });
  return (
    <Dialog {...modal.root}>
      <DialogContent {...modal.content}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            This channel is shared with your organization. You can remove your people or stop
            sharing it with your organization.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          {children}
          <FormMessage error={error} />
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" disabled={pending} onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
