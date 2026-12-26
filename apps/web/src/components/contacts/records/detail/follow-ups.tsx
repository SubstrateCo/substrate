import { followUpFormSchema } from "@substrate/contracts/contacts/follow-up-forms";

import { revalidateLogic, useForm } from "@tanstack/react-form";
import { useQuery } from "@tanstack/react-query";

import { useState } from "react";

import { followUpFields } from "./follow-up-fields";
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
import { useTaskPreviewFields } from "@/components/tasks/task-preview-fields";
import { DueDate } from "@/components/time/due-date";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldContent, FieldLabel } from "@/components/ui/field";
import { Item, ItemActions, ItemContent, ItemMedia } from "@/components/ui/item";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { recordPrompt } from "@/lib/agents/action-prompt";
import { workLink } from "@/lib/navigation/record-links";
import { resourceState } from "@/lib/resource-state";
import { useContactRecordMutation } from "@/queries/contact-records/mutations";
import { followUpsOptions } from "@/queries/contact-records/options";
import { useFieldAvailability } from "@/queries/objects/availability";
import { taskDestinationsOptions } from "@/queries/tasks/options";
import { ListTodo } from "lucide-react";

export function NewFollowUp({
  entityId,
  name,
  kind,
}: {
  entityId: string;
  name: string;
  kind: WorkspaceReference["kind"];
}) {
  const display = useTaskPreviewFields();
  const [creating, setCreating] = useState(false);
  const askAgent = useAgentAction();
  if (!display.project) return null;
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        onClick={() =>
          askAgent(
            recordPrompt(
              kind,
              entityId,
              name,
              (token) =>
                `Create a follow-up task for ${token}, preserving it as the source record. ${display.assignee && display.dueDate ? "Task, project, assignee and due date" : "Task and project"}: `,
              "tasks",
            ),
            () => setCreating(true),
          )
        }
      >
        <ListTodo aria-hidden="true" />
        New follow-up
      </Button>
      {creating && <FollowUpEditor entityId={entityId} onClose={() => setCreating(false)} />}
    </>
  );
}

export function FollowUps({ entityId }: { entityId: string }) {
  const { organizationId } = useWorkspaceScope();
  const query = useQuery(followUpsOptions(organizationId, entityId));
  const display = useTaskPreviewFields();
  const state = resourceState(query);
  const tasks = state.data?.tasks;
  return (
    <PanelSection
      id="followUps"
      empty={tasks?.length === 0}
      aria-label="Follow-ups"
      title="Follow-ups"
      count={tasks?.length || undefined}
      description={
        display.dueDate &&
        Boolean(tasks?.length) &&
        !state.data?.nextAction &&
        "None of these has a due date."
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
              {(display.dueDate
                ? data.tasks
                : data.tasks.toSorted((a, b) => a.title.localeCompare(b.title))
              ).map((task) => (
                <li key={task.entityId}>
                  <Item asChild size="xs">
                    <IntentLink
                      {...workLink(organizationId, task.projectEntityId, task.entityId)}
                      intent={{ organizationId, kind: "task", id: task.entityId }}
                    >
                      {display.status && (
                        <ItemMedia>
                          <TaskStatusIcon status={task.status} />
                        </ItemMedia>
                      )}
                      <ItemContent>
                        <span className="truncate">{task.title}</span>
                      </ItemContent>
                      {display.dueDate && (
                        <ItemActions>
                          {task.dueDate ? (
                            <DueDate value={task.dueDate} />
                          ) : (
                            <span className="text-xs text-muted-foreground">Unscheduled</span>
                          )}
                        </ItemActions>
                      )}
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
  const { organizationId, userId } = useWorkspaceScope();
  const fields = useFieldAvailability({ organizationId, userId, objectKey: "task" });
  const writable = (id: string) =>
    fields.status === "ready" && fields.supports(id) && fields.supports(id, "write");
  const due = writable("dueDate");
  const describe = writable("description");
  const [draftError, setDraftError] = useState<Error>();
  const project = fields.status === "ready" && fields.supports("projectEntityId");
  const canCreate = project && writable("title");
  const projects = useQuery({ ...taskDestinationsOptions(organizationId), enabled: project });
  const ready = project && projects.isSuccess && projects.fetchStatus === "idle";
  const destinations = ready ? projects.data : [];
  const allowed = (id: string) => destinations.some((p) => p.entityId === id);
  const mutation = useContactRecordMutation(organizationId);
  const [requestId] = useState(() => crypto.randomUUID());
  const form = useForm({
    defaultValues: { title: "", projectId: "", dueDate: "", description: "", consent: false },
    validationLogic: revalidateLogic({ mode: "blur", modeAfterSubmission: "change" }),
    validators: { onDynamic: followUpFormSchema },
    onSubmit: ({ value }) => {
      if (!canCreate || !allowed(value.projectId)) return;
      const input = followUpFields(value, writable);
      if (!input) {
        setDraftError(new Error("A field you edited is unavailable. Your draft has been kept."));
        return;
      }
      setDraftError(undefined);
      mutation.mutate(
        {
          action: "createFollowUp",
          organizationId,
          entityId,
          requestId,
          ...input,
        },
        { onSuccess: onClose },
      );
    },
  });
  return (
    <form.Subscribe
      selector={({ values }) => ({ projectId: values.projectId, consent: values.consent })}
    >
      {({ projectId, consent }) => (
        <FormDialog
          title="New follow-up"
          description="Create a task in an existing project. It links back to this customer record. No email or calendar invitation is sent."
          saveLabel="Create follow-up"
          disabled={!consent || !canCreate || !allowed(projectId)}
          pending={mutation.isPending}
          error={draftError ?? projects.error ?? mutation.error}
          errorDescription={
            draftError?.message ??
            "Couldn’t create this follow-up. Check your project access and try again."
          }
          onClose={onClose}
          onSubmit={() => void form.handleSubmit()}
        >
          {fields.status !== "loading" && !canCreate && (
            <p role="alert">Task fields are unavailable. Your draft has been kept.</p>
          )}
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
          {project && (
            <form.Field name="projectId">
              {(field) => (
                <SelectField
                  label="Project"
                  disabled={!destinations.length}
                  value={allowed(field.state.value) ? field.state.value : ""}
                  onChange={(id) => {
                    form.setFieldValue("consent", false);
                    field.handleChange(id);
                  }}
                  onBlur={field.handleBlur}
                  options={[
                    { value: "", label: "None" },
                    ...destinations.map((p) => ({
                      value: p.entityId,
                      label: p.name,
                    })),
                  ]}
                />
              )}
            </form.Field>
          )}
          {ready && !destinations.length && (
            <p role="status">You need edit access to an active project to create a follow-up.</p>
          )}
          {ready && projectId && !allowed(projectId) && destinations.length > 0 && (
            <p role="alert">The selected project is unavailable. Choose another project.</p>
          )}
          {due && (
            <form.Field name="dueDate">
              {(field) => (
                <DateField
                  label="Due date"
                  value={field.state.value}
                  onChange={field.handleChange}
                  onBlur={field.handleBlur}
                  errors={field.state.meta.errors}
                  description="No date means unscheduled."
                />
              )}
            </form.Field>
          )}
          {describe && (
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
          )}
          {project && (
            <form.Field name="consent">
              {(field) => (
                <Field orientation="horizontal">
                  <Checkbox
                    id="followup-consent"
                    disabled={!allowed(projectId)}
                    checked={field.state.value}
                    onCheckedChange={(checked) => {
                      field.handleChange(checked === true);
                      field.handleBlur();
                    }}
                  />
                  <FieldContent>
                    <FieldLabel htmlFor="followup-consent">
                      I approve sharing this task and all its details with the selected project’s
                      readers, who may not have access to this customer record.
                    </FieldLabel>
                  </FieldContent>
                </Field>
              )}
            </form.Field>
          )}
        </FormDialog>
      )}
    </form.Subscribe>
  );
}
