import type { OrganizationRole } from "@substrate/contracts/auth/permissions";
import { invitationFormSchema } from "@substrate/contracts/organizations/forms";

import { revalidateLogic, useForm } from "@tanstack/react-form";
import { useQuery } from "@tanstack/react-query";

import { useId, useRef, useState } from "react";

import { invitationDetailColumns } from "./invitation-columns";
import { InvitationDetails, InvitationSkeleton } from "./invitation-details";
import { useInvitationRows } from "./use-user-invitations";
import { isInvitationEmailFailure } from "@/api/auth/error";
import { getInvitationLink } from "@/api/organizations/requests";
import { AppTable, createAppColumnHelper } from "@/components/data-table";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { CopyButton } from "@/components/feedback/actions/copy-button";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { FormTextField } from "@/components/forms/form-text-field";
import { OptionSelect } from "@/components/forms/option-select";
import { RowAction, RowActions } from "@/components/layout/actions/row-actions";
import { GroupTitle, SettingsCard } from "@/components/layout/settings";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Heading } from "@/components/ui/heading";
import { Spinner } from "@/components/ui/spinner";
import { invitationRoles } from "@/lib/organizations/member-policy";
import { useInvitationMutations } from "@/queries/organizations/invitations/mutations";
import { invitationsQueryOptions } from "@/queries/organizations/invitations/options";
import { MailX, Send } from "lucide-react";
import { toast } from "sonner";

type InvitationListItem = {
  id: string;
  email: string;
  role: OrganizationRole;
  status: string;
  expired: boolean;
  expiresAt: Date | string;
};

const defaultRole: OrganizationRole = "member";
const subgridField = "min-w-0 @2xl:row-span-3 @2xl:grid @2xl:grid-rows-subgrid";

const column = createAppColumnHelper<InvitationListItem>();
const columns = column.columns([
  column.accessor("email", {
    header: "Email",
    cell: ({ row }) => (
      <span className="block truncate" title={row.original.email}>
        {row.original.email}
      </span>
    ),
  }),
  ...invitationDetailColumns<InvitationListItem>((invitation) => invitation.status),
]);

export function InvitationManager({
  organizationId,
  viewerRole,
  framed = false,
}: {
  organizationId: string;
  viewerRole: string;
  framed?: boolean;
}) {
  const invitationsQuery = useQuery({
    ...invitationsQueryOptions(organizationId),
    enabled: framed,
  });
  const invitations = useInvitationRows(invitationsQuery);
  const { invite, cancel } = useInvitationMutations(organizationId);
  const [confirming, setConfirming] = useState<InvitationListItem>();
  const [ownerInvite, setOwnerInvite] = useState<string>();
  const inviteButton = useRef<HTMLButtonElement>(null);
  const formId = useId();
  const roles = invitationRoles(viewerRole);
  const busy = invite.isPending || cancel.isPending;

  const sendInvite = (email: string, role: OrganizationRole, resend?: boolean) => {
    cancel.reset();
    invite.mutate(
      { email, role, resend },
      {
        onSuccess: () =>
          toast.success(resend ? "Invitation email resent." : "Invitation email sent."),
        onError: (error) => {
          if (isInvitationEmailFailure(error))
            toast.warning(
              resend
                ? "The invitation email didn’t send."
                : "Invitation created, but the email didn’t send.",
              { description: "Copy the invite link to share it." },
            );
          else if (resend)
            toast.error(
              actionErrorMessage(error, "We couldn’t resend this invitation. Please try again."),
            );
        },
      },
    );
  };

  const roleOptionFor = (role: OrganizationRole) =>
    roles.find((option) => option.value === role) ?? roles[0]!;

  const form = useForm({
    defaultValues: { email: "", role: defaultRole },
    validationLogic: revalidateLogic({ mode: "submit", modeAfterSubmission: "change" }),
    validators: { onDynamic: invitationFormSchema },
    onSubmit: ({ value }) => {
      if (busy) return;
      const { email } = invitationFormSchema.parse(value);
      const role = roleOptionFor(value.role).value;
      if (role === "owner") setOwnerInvite(email);
      else sendInvite(email, role);
    },
    onSubmitInvalid: () => document.getElementById(`${formId}-email`)?.focus(),
  });

  const inviteError =
    invite.variables?.resend || (invite.error && isInvitationEmailFailure(invite.error))
      ? undefined
      : invite.error;

  const formBlock = (
    <div className="@container">
      <form
        noValidate
        className="grid gap-4 @2xl:grid-cols-12 @2xl:gap-x-3 @2xl:gap-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          void form.handleSubmit();
        }}
      >
        <form.Field name="email">
          {(field) => (
            <div className={`${subgridField} @2xl:col-span-6`}>
              <FormTextField
                field={field}
                fieldLayout="responsive-subgrid"
                id={`${formId}-email`}
                name="email"
                type="email"
                label="Email"
                autoComplete="email"
                placeholder="name@company.com"
                aria-required
              />
            </div>
          )}
        </form.Field>
        <form.Field name="role">
          {(field) => {
            const option = roleOptionFor(field.state.value);
            return (
              <>
                <div className={`${subgridField} @2xl:col-span-3`}>
                  <Field layout="responsive-subgrid">
                    <FieldLabel htmlFor={`${formId}-role`}>Role</FieldLabel>
                    <OptionSelect
                      value={option.value}
                      options={roles}
                      onChange={field.handleChange}
                      trigger={{
                        id: `${formId}-role`,
                        width: "fill",
                        "aria-describedby": option.description ? `${formId}-role-desc` : undefined,
                      }}
                    />
                  </Field>
                </div>
                {option.description && (
                  <div className="-mt-1 @2xl:col-span-12 @2xl:row-start-4">
                    <FieldDescription id={`${formId}-role-desc`}>
                      {option.description}
                    </FieldDescription>
                  </div>
                )}
              </>
            );
          }}
        </form.Field>
        <div className="grid justify-self-start @2xl:col-span-3 @2xl:col-start-10 @2xl:row-start-2">
          <PendingButton ref={inviteButton} disabled={busy} pending={invite.isPending}>
            Send invitation
          </PendingButton>
        </div>
      </form>
      <FormMessage
        error={inviteError}
        errorDescription="We couldn’t update this invitation. Check the email and try again."
      />
      {ownerInvite && (
        <ConfirmDialog
          title="Invite an owner?"
          description={`${ownerInvite} will have full control of this organization, including invitations, roles, and other owners.`}
          confirmLabel="Send owner invitation"
          pending={invite.isPending}
          onClose={() => setOwnerInvite(undefined)}
          onRestoreFocus={() => inviteButton.current?.focus()}
          onConfirm={() => {
            sendInvite(ownerInvite, "owner");
            setOwnerInvite(undefined);
          }}
        />
      )}
    </div>
  );

  if (!framed) {
    return (
      <section className="space-y-4" aria-labelledby="invite-team-title">
        <Heading level={2} id="invite-team-title">
          Invite your team
        </Heading>
        {formBlock}
      </section>
    );
  }

  const actions = (invitation: InvitationListItem) =>
    invitation.status !== "pending" ? null : (
      <>
        {!invitation.expired && (
          <CopyButton
            grouped
            size="icon-sm"
            label={`Copy invite link for ${invitation.email}`}
            successMessage="Invite link copied"
            errorMessage="Couldn’t copy the invite link"
            onCopy={async () => {
              const { url } = await getInvitationLink({
                data: { organizationId, invitationId: invitation.id },
              });
              await navigator.clipboard.writeText(url);
            }}
          />
        )}
        <RowAction
          label={`Resend invitation to ${invitation.email}`}
          disabled={busy}
          onClick={() => sendInvite(invitation.email, invitation.role, true)}
        >
          <Send aria-hidden="true" />
        </RowAction>
        <RowAction
          destructive
          label={`Cancel invitation to ${invitation.email}`}
          disabled={busy}
          onClick={() => setConfirming(invitation)}
        >
          <MailX aria-hidden="true" />
        </RowAction>
      </>
    );

  return (
    <>
      <SettingsCard title="Invite people">{formBlock}</SettingsCard>
      <section aria-labelledby="sent-invitations-title" className="space-y-3">
        <GroupTitle id="sent-invitations-title" title="Sent invitations" />
        {cancel.isPending && (
          <div role="status" className="flex items-center text-muted-foreground">
            <Spinner aria-hidden="true" role="presentation" />
            <span className="sr-only">Canceling invitation</span>
          </div>
        )}
        <AppTable
          name="Invitations"
          columns={columns}
          data={invitations}
          getRowId={(row) => row.id}
          loading={invitationsQuery.isPending}
          loadingMessage="Loading invitations"
          error={invitationsQuery.error}
          errorTitle="Couldn’t load invitations"
          onRetry={() => void invitationsQuery.refetch()}
          empty={{
            variant: "compact",
            title: "No invitations yet",
            description: "Invitations you send appear here until they are accepted.",
            icon: Send,
          }}
          rowActions={{ label: () => "Invitation actions", width: "w-28", render: actions }}
          mobileSkeleton={<InvitationSkeleton />}
          renderMobileRow={(invitation) => (
            <>
              <p className="font-medium wrap-anywhere">{invitation.email}</p>
              <InvitationDetails invitation={invitation} status={invitation.status} />
              <RowActions label="Invitation actions">{actions(invitation)}</RowActions>
            </>
          )}
        />
        {confirming && (
          <ConfirmDialog
            destructive
            title="Cancel this invitation?"
            description={`${confirming.email} won’t be able to join with this invitation. You can invite them again later.`}
            cancelLabel="Keep invitation"
            confirmLabel="Cancel invitation"
            pending={cancel.isPending}
            onClose={() => setConfirming(undefined)}
            onConfirm={() => {
              invite.reset();
              cancel.mutate(confirming.id, {
                onSuccess: () => toast.success("Invitation canceled."),
                onError: (err) =>
                  toast.error(
                    actionErrorMessage(
                      err,
                      "We couldn’t cancel this invitation. Please try again.",
                    ),
                  ),
              });
              setConfirming(undefined);
            }}
          />
        )}
      </section>
    </>
  );
}
