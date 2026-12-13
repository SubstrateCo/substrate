import { createOrganizationFormSchema } from "@substrate/contracts/organizations/forms";

import { revalidateLogic, useForm } from "@tanstack/react-form";

import { useState } from "react";

import { workspaceSlug } from "./workspace-slug";
import { requestBillingSetup } from "@/components/billing/billing-setup";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { FormTextField } from "@/components/forms/form-text-field";
import { Button } from "@/components/ui/button";
import {
  useActivateOrganization,
  useCreateOrganization,
} from "@/queries/organizations/selection-mutations";

export function CreateOrganizationForm({ destination = "/messages" }: { destination?: string }) {
  const activate = useActivateOrganization(destination);
  const create = useCreateOrganization();
  const [editingSlug, setEditingSlug] = useState(false);
  const form = useForm({
    defaultValues: { name: "", slug: "" },
    validationLogic: revalidateLogic({ mode: "submit", modeAfterSubmission: "change" }),
    validators: { onDynamic: createOrganizationFormSchema },
    onSubmit: ({ value }) => {
      if (!create.isPending)
        create.mutate(createOrganizationFormSchema.parse(value), {
          onSuccess: (created) => {
            // The creator owns it: the workspace opens billing setup once when it loads.
            requestBillingSetup(sessionStorage, created.id);
            activate.mutate(created.id);
          },
        });
    },
    onSubmitInvalid: ({ formApi }) => {
      const field = formApi.getFieldMeta("name")?.isValid ? "slug" : "name";
      document.getElementById(`organization-${field}`)?.focus();
    },
  });
  const created = create.data;
  if (created) {
    return (
      <div className="space-y-4">
        <p className="text-sm">{created.name} was created. Continue to open it.</p>
        <FormMessage
          error={activate.error}
          errorDescription="Your workspace was created, but we couldn’t open it. Try again without creating another one."
        />
        <PendingButton
          className="w-full"
          size="lg"
          pending={activate.isPending}
          onClick={() => activate.mutate(created.id)}
        >
          Continue setup
        </PendingButton>
      </div>
    );
  }
  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      <form.Field
        name="name"
        listeners={{
          // The slug follows the name until someone edits the slug field.
          onChange: ({ value, fieldApi }) => {
            if (fieldApi.form.getFieldMeta("slug")?.isTouched) return;
            fieldApi.form.setFieldValue("slug", workspaceSlug(value), { dontUpdateMeta: true });
          },
        }}
      >
        {(field) => (
          <FormTextField
            field={field}
            id="organization-name"
            label="Workspace name"
            placeholder="For example: Northwind Labs"
            autoComplete="organization"
            aria-required
          />
        )}
      </form.Field>
      <form.Subscribe selector={(state) => state.values}>
        {({ name, slug }) =>
          editingSlug || (name.trim().length > 0 && !slug) ? (
            <form.Field name="slug">
              {(field) => (
                <FormTextField
                  field={field}
                  id="organization-slug"
                  label="Workspace slug"
                  description="Filled in from the name. Use lowercase letters, numbers, and hyphens."
                  placeholder="For example: northwind-labs"
                  autoCapitalize="none"
                  spellCheck={false}
                  aria-required
                />
              )}
            </form.Field>
          ) : (
            slug && (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <span className="min-w-0 wrap-anywhere">Workspace slug: {slug}</span>
                <Button type="button" variant="link" size="sm" onClick={() => setEditingSlug(true)}>
                  Edit
                </Button>
              </div>
            )
          )
        }
      </form.Subscribe>
      <FormMessage
        error={create.error}
        errorDescription="We couldn’t create your workspace. Check the name and slug, then try again."
      />
      <PendingButton className="w-full" size="lg" pending={create.isPending}>
        Create workspace
      </PendingButton>
    </form>
  );
}
