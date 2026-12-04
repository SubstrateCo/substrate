import { useForm, useSelector } from "@tanstack/react-form";
import { useQuery } from "@tanstack/react-query";

import type { ComponentProps } from "react";

import { SharingInvitationForm } from "./sharing-invitation-form";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { ErrorState } from "@/components/feedback/states/error-state";
import { OptionSelect } from "@/components/forms/option-select";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldLabel } from "@/components/ui/field";
import { Separator } from "@/components/ui/separator";
import { connectionOptions } from "@/queries/connections/options";
import { workspacePeopleQueryOptions } from "@/queries/organizations/people";

export function ConversationSharingForm({
  organizationId,
  channel,
  host,
  onShare,
  ...props
}: ComponentProps<typeof SharingInvitationForm> & {
  organizationId: string;
  channel: boolean;
  host: boolean;
  onShare: (partnerOrganizationId: string, onSuccess: () => void) => void;
}) {
  if (!channel) return <SharingInvitationForm {...props} />;
  return (
    <ChannelSharingForm {...props} organizationId={organizationId} host={host} onShare={onShare} />
  );
}

function ChannelSharingForm({
  organizationId,
  host,
  onShare,
  onInvite,
  title,
  available,
  pending,
  error,
  onClose,
  onRestoreFocus,
  children,
}: ComponentProps<typeof SharingInvitationForm> & {
  organizationId: string;
  host: boolean;
  onShare: (partnerOrganizationId: string, onSuccess: () => void) => void;
}) {
  const connections = useQuery({ ...connectionOptions(organizationId), enabled: host });
  const people = useQuery({ ...workspacePeopleQueryOptions(organizationId), enabled: !host });
  const form = useForm({
    defaultValues: { selected: "", confirmed: false },
    onSubmit: ({ value, formApi }) => {
      const clear = () => formApi.setFieldValue("selected", "");
      if (host) onShare(value.selected, clear);
      else onInvite(value.selected, clear);
    },
  });
  const ready = useSelector(
    form.store,
    (state) => !!state.values.selected && state.values.confirmed,
  );
  const partners =
    connections.data?.connections.filter(
      (connection) => connection.approval === "active" && !connection.disconnectedAt,
    ) ?? [];
  const query = host ? connections : people;
  const options = host
    ? partners.map((partner) => ({ value: partner.partnerOrganizationId, label: partner.name }))
    : (people.data ?? []).map((person) => ({ value: person.email, label: person.name }));
  return (
    <FormDialog
      title={title}
      description={
        host
          ? "Share this channel with a connected organization. Its admin reviews the request in the app. Other channels and private records stay private."
          : "Choose someone from your organization. They accept an in-app invitation before they get access to this channel."
      }
      saveLabel={host ? "Share channel" : "Invite member"}
      pending={pending}
      disabled={!available || !ready || query.isPending || !!query.error}
      error={error}
      errorDescription="We couldn’t share this channel. Try again."
      onClose={onClose}
      onRestoreFocus={onRestoreFocus}
      onSubmit={() => form.handleSubmit()}
    >
      {available && (
        <>
          <form.Field name="selected">
            {(field) => (
              <Field>
                <FieldLabel htmlFor="sharing-partner">
                  {host ? "Connected organization" : "Organization member"}
                </FieldLabel>
                <OptionSelect
                  value={field.state.value}
                  onChange={field.handleChange}
                  options={options}
                  trigger={{ id: "sharing-partner", className: "w-full" }}
                  placeholder={query.isPending ? "Loading organizations" : "Choose an organization"}
                  disabled={pending || query.isPending || !!query.error}
                />
              </Field>
            )}
          </form.Field>
          {query.error ? (
            <ErrorState
              variant="compact"
              title="Couldn’t load connections"
              onRetry={() => void query.refetch()}
            />
          ) : (
            host &&
            !query.isPending &&
            !partners.length && (
              <p className="text-sm text-muted-foreground">
                Connect a partner first in Workspace settings → External collaboration.
              </p>
            )
          )}
          <form.Field name="confirmed">
            {(field) => (
              <Field orientation="horizontal">
                <Checkbox
                  id="sharing-history"
                  checked={field.state.value}
                  onCheckedChange={(value) => field.handleChange(value === true)}
                  onBlur={field.handleBlur}
                  disabled={pending}
                />
                <FieldLabel htmlFor="sharing-history">
                  I understand participants can read all earlier channel messages
                </FieldLabel>
              </Field>
            )}
          </form.Field>
          <Separator />
        </>
      )}
      {children}
    </FormDialog>
  );
}
