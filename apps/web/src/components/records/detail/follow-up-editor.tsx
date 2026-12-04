import { followUpFormSchema, toFollowUpFields } from "@substrate/contracts/crm/forms";

import { revalidateLogic, useForm } from "@tanstack/react-form";
import { useQuery } from "@tanstack/react-query";

import { useState } from "react";

import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { DateField } from "@/components/forms/date-field";
import { FormTextField } from "@/components/forms/form-text-field";
import { SelectField } from "@/components/forms/select-field";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldContent, FieldLabel } from "@/components/ui/field";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { resourceState } from "@/lib/resource-state";
import { useCrmMutation } from "@/queries/crm/mutations";
import { projectsQueryOptions } from "@/queries/tasks/options";

export function FollowUpEditor({ entityId, onClose }: { entityId: string; onClose: () => void }) {
  const { organizationId } = useWorkspaceScope();
  const projects = useQuery(projectsQueryOptions(organizationId));
  const mutation = useCrmMutation(organizationId);
  const [requestId] = useState(() => crypto.randomUUID());
  const form = useForm({
    defaultValues: { title: "", projectId: "", dueDate: "", description: "", consent: false },
    validationLogic: revalidateLogic({ mode: "blur", modeAfterSubmission: "change" }),
    validators: { onDynamic: followUpFormSchema },
    onSubmit: ({ value }) =>
      mutation.mutate(
        {
          action: "createFollowUp",
          organizationId,
          entityId,
          requestId,
          ...toFollowUpFields(value),
        },
        { onSuccess: onClose },
      ),
  });
  return (
    <form.Subscribe selector={(state) => !state.values.projectId || !state.values.consent}>
      {(incomplete) => (
        <FormDialog
          title="New follow-up"
          description="Create a task in an existing project. It links back to this customer record. No email or calendar invitation is sent."
          saveLabel="Create follow-up"
          disabled={incomplete}
          pending={mutation.isPending}
          error={projects.error ?? mutation.error}
          errorDescription="Couldn’t create this follow-up. Check your project access and try again."
          onClose={onClose}
          onSubmit={() => void form.handleSubmit()}
        >
          <form.Field name="title">
            {(field) => (
              <FormTextField
                field={field}
                id="followup-title"
                label="Title"
                maxLength={300}
                aria-required
              />
            )}
          </form.Field>
          <form.Field name="projectId">
            {(field) => (
              <SelectField
                label="Project"
                value={field.state.value}
                onChange={(value) => field.handleChange(value)}
                onBlur={field.handleBlur}
                options={[
                  { value: "", label: "None" },
                  ...(resourceState(projects).data ?? []).map((project) => ({
                    value: project.entityId,
                    label: project.name,
                  })),
                ]}
              />
            )}
          </form.Field>
          <form.Field name="dueDate">
            {(field) => (
              <DateField
                label="Due date"
                value={field.state.value}
                onChange={field.handleChange}
                onBlur={field.handleBlur}
                errors={field.state.meta.errors}
                description="No date means unscheduled. Manage assignment and completion in the task."
              />
            )}
          </form.Field>
          <form.Field name="description">
            {(field) => (
              <FormTextField
                field={field}
                id="followup-description"
                label="Description"
                multiline
                maxLength={20000}
              />
            )}
          </form.Field>
          <form.Field name="consent">
            {(field) => (
              <Field orientation="horizontal">
                <Checkbox
                  id="followup-consent"
                  checked={field.state.value}
                  onCheckedChange={(checked) => {
                    field.handleChange(checked === true);
                    // A stale blur error would block the first submit, so a change revalidates.
                    field.handleBlur();
                  }}
                />
                <FieldContent>
                  <FieldLabel htmlFor="followup-consent">
                    I approve sharing this task’s title and description with the selected project’s
                    readers, who may not have access to this customer record.
                  </FieldLabel>
                </FieldContent>
              </Field>
            )}
          </form.Field>
        </FormDialog>
      )}
    </form.Subscribe>
  );
}
