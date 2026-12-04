import { createOrganizationFormSchema } from "@substrate/contracts/organizations/forms";

import { revalidateLogic, useForm } from "@tanstack/react-form";

import { useState } from "react";

import { PendingButton } from "../../feedback/actions/pending-button";
import { workspaceSlug } from "./workspace-slug";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { FormTextField } from "@/components/forms/form-text-field";
import { Button } from "@/components/ui/button";

export function CreateOrganizationForm({
  pending = false,
  error,
  onSubmit,
}: {
  pending?: boolean;
  error?: Error | null;
  onSubmit: (organization: { name: string; slug: string }) => void;
}) {
  const [editingSlug, setEditingSlug] = useState(false);
  const form = useForm({
    defaultValues: { name: "", slug: "" },
    validationLogic: revalidateLogic({ mode: "submit", modeAfterSubmission: "change" }),
    validators: { onDynamic: createOrganizationFormSchema },
    onSubmit: ({ value }) => {
      if (!pending) onSubmit(createOrganizationFormSchema.parse(value));
    },
    onSubmitInvalid: ({ formApi }) => {
      const field = formApi.getFieldMeta("name")?.isValid ? "slug" : "name";
      document.getElementById(`organization-${field}`)?.focus();
    },
  });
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
        error={error}
        errorDescription="We couldn’t create your workspace. Check the name and slug, then try again."
      />
      <PendingButton className="w-full" size="lg" pending={pending}>
        Create workspace
      </PendingButton>
    </form>
  );
}
