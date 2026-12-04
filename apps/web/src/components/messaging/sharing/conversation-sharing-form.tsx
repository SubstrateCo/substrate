import { sharingInvitationFormSchema } from "@substrate/contracts/messaging/forms";

import { revalidateLogic, useForm, useSelector } from "@tanstack/react-form";
import { useQuery } from "@tanstack/react-query";

import type { ComponentProps, ReactNode, RefObject } from "react";

import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { useFocusAfterRender } from "@/components/feedback/dialogs/use-focus-after-render";
import { ErrorState } from "@/components/feedback/states/error-state";
import { FormTextField } from "@/components/forms/form-text-field";
import { OptionSelect } from "@/components/forms/option-select";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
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

function SharingInvitationForm({
  title,
  available,
  hint,
  pending,
  error,
  inputRef,
  onInvite,
  onClose,
  onRestoreFocus,
  children,
}: {
  title: string;
  available: boolean;
  hint?: string;
  pending: boolean;
  error?: Error | null;
  inputRef: RefObject<HTMLElement | null>;
  onInvite: (email: string, onSuccess: () => void) => void;
  onClose: () => void;
  onRestoreFocus?: () => void;
  children: ReactNode;
}) {
  const focusAfterRender = useFocusAfterRender();
  const form = useForm({
    defaultValues: { email: "", confirmed: false },
    validationLogic: revalidateLogic({ mode: "submit", modeAfterSubmission: "change" }),
    validators: { onDynamic: sharingInvitationFormSchema },
    onSubmit: ({ value }) => {
      if (!available || pending) return;
      const invitation = sharingInvitationFormSchema.parse(value);
      onInvite(invitation.email, () => {
        form.reset({ email: "", confirmed: true });
        focusAfterRender(() => inputRef.current);
      });
    },
    onSubmitInvalid: ({ formApi }) => {
      if (!formApi.getFieldMeta("email")?.isValid) inputRef.current?.focus();
      else document.getElementById("sharing-history")?.focus();
    },
  });
  const confirmed = useSelector(form.store, (state) => state.values.confirmed);
  return (
    <FormDialog
      title={title}
      description="Work with people from other organizations. They see this conversation only, never your workspace or its private records."
      saveLabel="Send invitation"
      pending={pending}
      disabled={!available || !confirmed}
      onClose={onClose}
      onRestoreFocus={onRestoreFocus}
      onSubmit={() => form.handleSubmit()}
      error={error}
      errorDescription="We couldn’t send this invitation. Try again."
    >
      {available && (
        <>
          <form.Field name="email">
            {(field) => (
              <FormTextField
                ref={(element: HTMLInputElement | HTMLTextAreaElement | null) => {
                  inputRef.current = element;
                }}
                field={field}
                id="sharing-email"
                type="email"
                label="Invite by email"
                required
                placeholder="name@partner.com"
                autoComplete="off"
                disabled={pending}
                description={hint}
              />
            )}
          </form.Field>
          <form.Field name="confirmed">
            {(field) => (
              <Field data-invalid={!field.state.meta.isValid}>
                <div className="flex items-start gap-3">
                  <Checkbox
                    id="sharing-history"
                    checked={field.state.value}
                    onCheckedChange={(value) => field.handleChange(value === true)}
                    onBlur={field.handleBlur}
                    disabled={pending}
                    aria-invalid={!field.state.meta.isValid}
                    aria-describedby={
                      !field.state.meta.isValid ? "sharing-history-error" : undefined
                    }
                  />
                  <FieldLabel htmlFor="sharing-history">
                    I understand invited people can read all earlier messages
                  </FieldLabel>
                </div>
                {!field.state.meta.isValid && (
                  <FieldError id="sharing-history-error" errors={field.state.meta.errors} />
                )}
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
