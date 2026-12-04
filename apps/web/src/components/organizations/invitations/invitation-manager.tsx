import type { OrganizationRole } from "@substrate/contracts/auth/permissions";
import { invitationFormSchema } from "@substrate/contracts/organizations/forms";

import { revalidateLogic, useForm } from "@tanstack/react-form";
import { useMutation, useQuery } from "@tanstack/react-query";

import { useId, useRef, useState } from "react";

import { CopyButton } from "../../feedback/actions/copy-button";
import { PendingButton } from "../../feedback/actions/pending-button";
import { ConfirmDialog } from "../../feedback/dialogs/confirm-dialog";
import { RowAction, RowActions } from "../../layout/actions/row-actions";
import { AppTable, createAppColumnHelper } from "../../table/index";
import { invitationDetailColumns } from "./invitation-columns";
import { InvitationDetails, InvitationSkeleton } from "./invitation-details";
import { isInvitationEmailFailure } from "@/api/auth/error";
import { getInvitationLink } from "@/api/organizations/requests";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { FormTextField } from "@/components/forms/form-text-field";
import { OptionSelect } from "@/components/forms/option-select";
import { GroupTitle, SettingsCard } from "@/components/layout/settings-section";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Heading } from "@/components/ui/heading";
import { Spinner } from "@/components/ui/spinner";
import { useExpiryTime } from "@/hooks/timing/use-expiry-time";
import { isInvitationExpired } from "@/lib/organizations/invitations";
import { invitationRoles, type organizationRoles } from "@/lib/organizations/member-policy";
import { resourceState } from "@/lib/resource-state";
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
const inviteDescription = "Invite people by email. They join with the role you pick.";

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
  const now = useExpiryTime(invitationsQuery.data?.map((invitation) => invitation.expiresAt));
  const { invite, cancel } = useInvitationMutations(organizationId);
  const { mutateAsync: readInvitationLink } = useMutation({
    mutationFn: async (invitationId: string) =>
      (await getInvitationLink({ data: { organizationId, invitationId } })).url,
  });
  const { mutate: sendInvite, reset: resetInvite } = invite;
  const { mutate: cancelInvite, reset: resetCancel } = cancel;
  const [confirming, setConfirming] = useState<InvitationListItem>();
  const onInvite = (email: string, role: OrganizationRole, resend?: boolean) => {
    resetCancel();
    sendInvite(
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
    resetInvite();
    cancelInvite(id, {
      onSuccess: () => toast.success("Invitation canceled."),
      onError: (error) =>
        toast.error(
          actionErrorMessage(error, "We couldn’t cancel this invitation. Please try again."),
        ),
    });
  };
  const onCopyLink = async (id: string) => {
    await navigator.clipboard.writeText(await readInvitationLink(id));
  };
  const invitations =
    resourceState(invitationsQuery).data?.map((invitation) => ({
      ...invitation,
      expired: isInvitationExpired(invitation.expiresAt, now),
    })) ?? emptyInvitations;
  const busy = invite.isPending || cancel.isPending;
  const actions: InvitationActionProps = {
    busy,
    onInvite,
    onCancel: (id) => setConfirming(invitations.find((invitation) => invitation.id === id)),
    onCopyLink,
  };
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
          <p className="text-sm text-muted-foreground">{inviteDescription}</p>
        </header>
        {form}
      </section>
    );
  return (
    <>
      <SettingsCard title="Invite people" description={inviteDescription}>
        {form}
      </SettingsCard>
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
            render: (invitation) => <InvitationActions invitation={invitation} {...actions} />,
          }}
          mobileSkeleton={<InvitationSkeleton />}
          renderMobileRow={(invitation) => (
            <>
              <p className="font-medium wrap-anywhere">{invitation.email}</p>
              <InvitationDetails invitation={invitation} status={invitation.status} />
              <RowActions label="Invitation actions">
                <InvitationActions invitation={invitation} {...actions} />
              </RowActions>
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
const emptyInvitations: InvitationListItem[] = [];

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

type InvitationActionProps = {
  busy: boolean;
  onInvite: (email: string, role: InvitationListItem["role"], resend?: boolean) => void;
  onCancel: (id: string) => void;
  onCopyLink: (id: string) => Promise<void>;
};

function InvitationActions({
  invitation,
  busy,
  onInvite,
  onCancel,
  onCopyLink,
}: InvitationActionProps & { invitation: InvitationListItem }) {
  if (invitation.status !== "pending") return null;
  return (
    <>
      {!invitation.expired && (
        <CopyButton
          grouped
          size="icon-sm"
          label={`Copy invite link for ${invitation.email}`}
          successMessage="Invite link copied"
          errorMessage="Couldn’t copy the invite link"
          onCopy={() => onCopyLink(invitation.id)}
        />
      )}
      <RowAction
        label={`Resend invitation to ${invitation.email}`}
        disabled={busy}
        onClick={() => onInvite(invitation.email, invitation.role, true)}
      >
        <Send aria-hidden="true" />
      </RowAction>
      <RowAction
        destructive
        label={`Cancel invitation to ${invitation.email}`}
        disabled={busy}
        onClick={() => onCancel(invitation.id)}
      >
        <MailX aria-hidden="true" />
      </RowAction>
    </>
  );
}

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
            <FormTextField
              field={field}
              fieldClassName={`${subgridField} ${emailColumn}`}
              id={`${id}-email`}
              name="email"
              type="email"
              label="Email"
              autoComplete="email"
              placeholder="name@company.com"
              aria-required
            />
          )}
        </form.Field>
        <form.Field name="role">
          {(field) => {
            const roleOption = roleOptionFor(field.state.value);
            return (
              <>
                <Field className={`${subgridField} ${roleColumn}`}>
                  <FieldLabel htmlFor={`${id}-role`}>Role</FieldLabel>
                  <OptionSelect
                    value={roleOption.value}
                    options={roles}
                    onChange={field.handleChange}
                    trigger={{
                      id: `${id}-role`,
                      className: "w-full",
                      "aria-describedby": `${id}-role-description`,
                    }}
                  />
                </Field>
                <FieldDescription
                  id={`${id}-role-description`}
                  className="@2xl:col-span-12 @2xl:row-start-4"
                >
                  {roleOption.description}
                </FieldDescription>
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
