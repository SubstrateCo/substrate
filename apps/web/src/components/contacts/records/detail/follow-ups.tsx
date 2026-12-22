import {
  followUpFormSchema,
  toFollowUpFields,
} from "@substrate/contracts/contacts/follow-up-forms";

import { revalidateLogic, useForm } from "@tanstack/react-form";
import { useQuery } from "@tanstack/react-query";

import { useState } from "react";

import { useAgentAction } from "@/components/agents/prompts/use-agent-action";
import { ContentNotice } from "@/components/feedback/content-notice";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { DateField } from "@/components/forms/date-field";
import { FormTextField } from "@/components/forms/form-text-field";
import { SelectField } from "@/components/forms/select-field";
import { recordRows } from "@/components/layout/record-section";
import { IntentLink } from "@/components/links/intent-link";
import type { WorkspaceReference } from "@/components/messaging/references/entity-reference";
import { PanelSection } from "@/components/records/panel/panel-section";
import { RecordResourceBoundary } from "@/components/records/record-resource-state";
import { TaskStatusIcon } from "@/components/tasks/task-cues/task-status-icon";
import { DueDate } from "@/components/time/due-date";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldContent, FieldLabel } from "@/components/ui/field";
import { Item, ItemActions, ItemContent, ItemMedia } from "@/components/ui/item";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { recordPrompt } from "@/lib/agents/action-prompt";
import { workLink } from "@/lib/navigation/record-links";
import { resourceState } from "@/lib/resource-state";
import { useContactRecordMutation } from "@/queries/contact-records/mutations";
import { followUpsOptions } from "@/queries/contact-records/options";
import { projectsQueryOptions } from "@/queries/tasks/options";
import { ListTodo } from "lucide-react";

export function FollowUps({
  entityId,
  name,
  kind,
  canCreate,
}: {
  entityId: string;
  name: string;
  kind: WorkspaceReference["kind"];
  canCreate: boolean;
}) {
  const { organizationId } = useWorkspaceScope();
  const query = useQuery(followUpsOptions(organizationId, entityId));
  const [creating, setCreating] = useState(false);
  const askAgent = useAgentAction();
  const state = resourceState(query);
  const tasks = state.data?.tasks;
  return (
    <PanelSection
      id="followUps"
      empty={tasks?.length === 0}
      create={
        canCreate && {
          label: "New follow-up",
          icon: ListTodo,
          onClick: () =>
            askAgent(
              recordPrompt(
                kind,
                entityId,
                name,
                (token) =>
                  `Create a follow-up task for ${token}, preserving it as the source record. Task, project, assignee and due date: `,
                "tasks",
              ),
              () => setCreating(true),
            ),
        }
      }
      overlay={
        creating && <FollowUpEditor entityId={entityId} onClose={() => setCreating(false)} />
      }
      aria-label="Follow-ups"
      title="Follow-ups"
      count={tasks?.length || undefined}
      description={
        Boolean(tasks?.length) && !state.data?.nextAction && "None of these has a due date."
      }
    >
      <RecordResourceBoundary
        compact
        noun="follow-ups"
        state={state}
        onRetry={() => void query.refetch()}
        loading={<LoadingState label="Loading follow-ups" variant="inline" />}
      >
        {(data) =>
          !data.tasks.length ? (
            <ContentNotice variant="inline" title="No open follow-ups you can read" />
          ) : (
            <ul className={recordRows}>
              {data.tasks.map((task) => (
                <li key={task.entityId}>
                  <Item asChild size="xs">
                    <IntentLink
                      {...workLink(organizationId, task.projectEntityId, task.entityId)}
                      intent={{ organizationId, kind: "task", id: task.entityId }}
                    >
                      <ItemMedia>
                        <TaskStatusIcon status={task.status} />
                      </ItemMedia>
                      <ItemContent>
                        <span className="truncate">{task.title}</span>
                      </ItemContent>
                      <ItemActions>
                        {task.dueDate ? (
                          <DueDate value={task.dueDate} />
                        ) : (
                          <span className="text-xs text-muted-foreground">Unscheduled</span>
                        )}
                      </ItemActions>
                    </IntentLink>
                  </Item>
                </li>
              ))}
            </ul>
          )
        }
      </RecordResourceBoundary>
    </PanelSection>
  );
}

function FollowUpEditor({ entityId, onClose }: { entityId: string; onClose: () => void }) {
  const { organizationId } = useWorkspaceScope();
  const projects = useQuery(projectsQueryOptions(organizationId));
  const mutation = useContactRecordMutation(organizationId);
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
                onChange={field.handleChange}
                onBlur={field.handleBlur}
                options={[
                  { value: "", label: "None" },
                  ...(resourceState(projects).data ?? []).map((p) => ({
                    value: p.entityId,
                    label: p.name,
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
