import type { OrganizationRole } from "@substrate/contracts/auth/permissions";
import { invitationFormSchema } from "@substrate/contracts/organizations/forms";

import { revalidateLogic, useForm } from "@tanstack/react-form";
import { useMutation, useQuery } from "@tanstack/react-query";

import { useId, useRef, useState } from "react";

import { CopyButton } from "../../feedback/actions/copy-button";
import { ConfirmDialog } from "../../feedback/dialogs/confirm-dialog";
import { AppTable, createAppColumnHelper } from "../../table/index";
import { invitationDetailColumns } from "./invitation-columns";
import { InvitationDetails, InvitationSkeleton } from "./invitation-details";
import { useInvitationRows } from "./use-user-invitations";
import { isInvitationEmailFailure } from "@/api/auth/error";
import { getInvitationLink } from "@/api/organizations/requests";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { FormTextField } from "@/components/forms/form-text-field";
import { OptionSelect } from "@/components/forms/option-select";
import { RowAction, RowActions } from "@/components/layout/actions/row-actions";
import { GroupTitle, SettingsCard } from "@/components/layout/settings-section";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Heading } from "@/components/ui/heading";
import { Spinner } from "@/components/ui/spinner";
import { invitationRoles, type organizationRoles } from "@/lib/organizations/member-policy";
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

type InvitationRoleOption = (typeof organizationRoles)[number];

const emailFailedMessage = "Copy the invite link to share it.";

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
  const { mutateAsync: readInvitationLink } = useMutation({
    mutationFn: async (invitationId: string) =>
      (await getInvitationLink({ data: { organizationId, invitationId } })).url,
  });
  const [confirming, setConfirming] = useState<InvitationListItem>();
  const onInvite = (email: string, role: OrganizationRole, resend?: boolean) => {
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
              { description: emailFailedMessage },
            );
          else if (resend)
            toast.error(
              actionErrorMessage(error, "We couldn’t resend this invitation. Please try again."),
            );
        },
      },
    );
  };
  const onCancel = (id: string) => {
    invite.reset();
    cancel.mutate(id, {
      onSuccess: () => toast.success("Invitation canceled."),
      onError: (error) =>
        toast.error(
          actionErrorMessage(error, "We couldn’t cancel this invitation. Please try again."),
        ),
    });
  };
  const busy = invite.isPending || cancel.isPending;
  const form = (
    <div className="@container">
      <InvitationForm
        roles={invitationRoles(viewerRole)}
        sending={invite.isPending}
        disabled={busy}
        onInvite={onInvite}
      />
      <FormMessage
        error={
          invite.variables?.resend || (invite.error && isInvitationEmailFailure(invite.error))
            ? undefined
            : invite.error
        }
        errorDescription="We couldn’t update this invitation. Check the email and try again."
      />
    </div>
  );
  if (!framed)
    return (
      <section className="space-y-4" aria-labelledby="invite-team-title">
        <header className="space-y-1">
          <Heading level={2} id="invite-team-title">
            Invite your team
          </Heading>
        </header>
        {form}
      </section>
    );
  const actions = (invitation: InvitationListItem) => {
    const { id, email, role, status, expired } = invitation;
    if (status !== "pending") return null;
    return (
      <>
        {!expired && (
          <CopyButton
            grouped
            size="icon-sm"
            label={`Copy invite link for ${email}`}
            successMessage="Invite link copied"
            errorMessage="Couldn’t copy the invite link"
            onCopy={async () => navigator.clipboard.writeText(await readInvitationLink(id))}
          />
        )}
        <RowAction
          label={`Resend invitation to ${email}`}
          disabled={busy}
          onClick={() => onInvite(email, role, true)}
        >
          <Send aria-hidden="true" />
        </RowAction>
        <RowAction
          destructive
          label={`Cancel invitation to ${email}`}
          disabled={busy}
          onClick={() => setConfirming(invitation)}
        >
          <MailX aria-hidden="true" />
        </RowAction>
      </>
    );
  };
  return (
    <>
      <SettingsCard title="Invite people">{form}</SettingsCard>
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
          rowActions={{
            label: () => "Invitation actions",
            width: "w-28",
            render: actions,
          }}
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
              onCancel(confirming.id);
              setConfirming(undefined);
            }}
          />
        )}
      </section>
    </>
  );
}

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

const subgridField = "min-w-0 @2xl:row-span-3 @2xl:grid @2xl:grid-rows-subgrid";
const emailColumn = "@2xl:col-span-6";
const roleColumn = "@2xl:col-span-3";
const defaultRole: OrganizationRole = "member";

function InvitationForm({
  roles,
  sending,
  disabled,
  onInvite,
}: {
  roles: readonly InvitationRoleOption[];
  sending: boolean;
  disabled: boolean;
  onInvite: (email: string, role: OrganizationRole) => void;
}) {
  const id = useId();
  const inviteButton = useRef<HTMLButtonElement>(null);
  const [ownerInvite, setOwnerInvite] = useState<string>();
  const roleOptionFor = (role: OrganizationRole) =>
    roles.find((option) => option.value === role) ?? roles[0]!;
  const form = useForm({
    defaultValues: { email: "", role: defaultRole },
    validationLogic: revalidateLogic({ mode: "submit", modeAfterSubmission: "change" }),
    validators: { onDynamic: invitationFormSchema },
    onSubmit: ({ value }) => {
      if (disabled) return;
      const { email } = invitationFormSchema.parse(value);
      const role = roleOptionFor(value.role).value;
      if (role === "owner") setOwnerInvite(email);
      else onInvite(email, role);
    },
    onSubmitInvalid: () => document.getElementById(`${id}-email`)?.focus(),
  });
  return (
    <>
      <form
        noValidate
        className="grid gap-4 @2xl:grid-cols-12 @2xl:gap-x-3 @2xl:gap-y-2"
        onSubmit={(event) => {
          event.preventDefault();
          void form.handleSubmit();
        }}
      >
        <form.Field name="email">
          {(field) => (
            <div className={`${subgridField} ${emailColumn}`}>
              <FormTextField
                field={field}
                fieldLayout="responsive-subgrid"
                id={`${id}-email`}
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
            const roleOption = roleOptionFor(field.state.value);
            return (
              <>
                <div className={`${subgridField} ${roleColumn}`}>
                  <Field layout="responsive-subgrid">
                    <FieldLabel htmlFor={`${id}-role`}>Role</FieldLabel>
                    <OptionSelect
                      value={roleOption.value}
                      options={roles}
                      onChange={field.handleChange}
                      trigger={{
                        id: `${id}-role`,
                        className: "w-full",
                        "aria-describedby": roleOption.description
                          ? `${id}-role-description`
                          : undefined,
                      }}
                    />
                  </Field>
                </div>
                {roleOption.description && (
                  <div className="-mt-1 @2xl:col-span-12 @2xl:row-start-4">
                    <FieldDescription id={`${id}-role-description`}>
                      {roleOption.description}
                    </FieldDescription>
                  </div>
                )}
              </>
            );
          }}
        </form.Field>
        <PendingButton
          ref={inviteButton}
          className="justify-self-start @2xl:col-span-3 @2xl:col-start-10 @2xl:row-start-2"
          disabled={disabled}
          pending={sending}
        >
          Send invitation
        </PendingButton>
      </form>
      {ownerInvite && (
        <ConfirmDialog
          title="Invite an owner?"
          description={`${ownerInvite} will have full control of this organization, including invitations, roles, and other owners.`}
          confirmLabel="Send owner invitation"
          pending={sending}
          onClose={() => setOwnerInvite(undefined)}
          onRestoreFocus={() => inviteButton.current?.focus()}
          onConfirm={() => {
            onInvite(ownerInvite, "owner");
            setOwnerInvite(undefined);
          }}
        />
      )}
    </>
  );
}
