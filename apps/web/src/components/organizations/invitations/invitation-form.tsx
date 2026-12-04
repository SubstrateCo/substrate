import type { OrganizationRole } from "@substrate/contracts/auth/permissions";
import { invitationFormSchema } from "@substrate/contracts/organizations/forms";

import { revalidateLogic, useForm } from "@tanstack/react-form";

import { useId, useRef, useState } from "react";

import { PendingButton } from "../../feedback/actions/pending-button";
import { ConfirmDialog } from "../../feedback/dialogs/confirm-dialog";
import { FormTextField } from "@/components/forms/form-text-field";
import { OptionSelect } from "@/components/forms/option-select";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";

export type InvitationRoleOption = {
  value: OrganizationRole;
  label: string;
  description: string;
};

const subgridField = "min-w-0 @2xl:row-span-3 @2xl:grid @2xl:grid-rows-subgrid";
const emailColumn = "@2xl:col-span-6";
const roleColumn = "@2xl:col-span-3";
const defaultRole: OrganizationRole = "member";

export function InvitationForm({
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
