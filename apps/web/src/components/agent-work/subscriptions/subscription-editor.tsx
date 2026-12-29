import { eventGroups, type EventGroup } from "@substrate/contracts/activity";
import { subscriptionLimits, type SubscriptionView } from "@substrate/contracts/agent-work";
import { recordTypes } from "@substrate/contracts/records";

import { revalidateLogic, useForm, useSelector } from "@tanstack/react-form";
import { useQuery } from "@tanstack/react-query";

import { useId } from "react";

import { SourceWarning, TextField } from "../work-ui";
import { SubscriptionConversationPicker, SubscriptionFields } from "./subscription-pickers";
import { SubscriptionTaskVariant } from "./subscription-task-variant";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { SegmentedControl } from "@/components/forms/segmented-control";
import { SelectField } from "@/components/forms/select-field";
import { RecordPicker } from "@/components/records/record-picker";
import { taskStatusOptions } from "@/components/tasks/task-cues/task-options";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Switch } from "@/components/ui/switch";
import { useOrganizationApps } from "@/components/workspace/apps/organization-apps-context";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import {
  blankSubscriptionDraft,
  hasEventChoice,
  subscriptionDraft,
  subscriptionDraftErrors,
  taskVariantDraftError,
  type CreatedScope,
  type SubscriptionDraft,
  type SubscriptionDraftField,
} from "@/lib/agent-work/subscriptions/draft";
import {
  eventGroupLabels,
  subscribableContainerKinds,
  subscribableRecordKinds,
  subscribableTypes,
  subscriptionName,
} from "@/lib/agent-work/subscriptions/subscriptions";
import { projectsQueryOptions } from "@/queries/tasks/options";
import { useTaskConfiguration } from "@/queries/tasks/use-task-configuration";

const scopeOptions = [
  { value: "record", label: "One record" },
  { value: "container", label: "Everything in…" },
  { value: "type", label: "Record types" },
  { value: "conversation", label: "A conversation" },
] as const satisfies readonly { value: CreatedScope; label: string }[];

const eventDescriptions: Record<EventGroup, string> = {
  lifecycle: "Records created, archived or restored.",
  responsibility: "Changes to who is responsible.",
  progress: "Work moves to a different status.",
  content: "Changes to record fields, such as dates or titles.",
  related: "Records or discussions linked or unlinked.",
  comments: "New messages in a record’s discussion.",
};

const containerLabel = new Intl.ListFormat("en-US", { type: "disjunction" }).format(
  subscribableContainerKinds.map((kind) => recordTypes[kind].label),
);

const toggle = <T,>(values: readonly T[], value: T, on: boolean) =>
  on ? [...values, value] : values.filter((item) => item !== value);

type SubscriptionEditorProps = {
  agentName: string;
  editing?: SubscriptionView;
  supportsTaskVariants: boolean;
  pending: boolean;
  error: Error | string | null;
  onSave: (draft: SubscriptionDraft) => void;
  onCancel: () => void;
  onRestoreFocus: () => void;
};

function useSubscriptionForm({
  editing,
  supportsTaskVariants,
  pending,
  onSave,
}: SubscriptionEditorProps) {
  const id = useId();
  const { organizationId } = useWorkspaceScope();
  const eligible =
    supportsTaskVariants &&
    (!editing ||
      (editing.createdBy === "owner" &&
        editing.status === "active" &&
        editing.destination !== null));
  const form = useForm({
    defaultValues: editing ? subscriptionDraft(editing) : blankSubscriptionDraft(),
    validationLogic: revalidateLogic({ mode: "submit", modeAfterSubmission: "change" }),
    validators: {
      onDynamic: ({ value }) => {
        const errors = subscriptionDraftErrors(value, editing);
        const variantError = taskVariantDraftError(value.taskVariant, configuration.data);
        if (variantError) errors.taskVariant = variantError;
        return Object.keys(errors).length > 0 ? errors : undefined;
      },
    },
    onSubmit: ({ value }) => !pending && onSave(value),
  });
  const draft = useSelector(form.store, (state) => state.values);
  const projectScope = eligible && draft.scope === "container";
  const projects = useQuery({
    ...projectsQueryOptions(organizationId),
    enabled: projectScope && !editing && !!draft.recordId,
  });
  let projectId: string | undefined;
  if (projectScope && !editing)
    projectId = projects.data?.find((project) => project.entityId === draft.recordId)?.entityId;
  if (projectScope && editing?.scopeRecord?.entityType === "project")
    projectId = editing.scopeRecord.id;
  const configuration = useTaskConfiguration(organizationId, projectId);
  const errors = useSelector(form.store, (state) => state.errorMap.onDynamic) ?? {};
  const fieldId = (name: string) => `${id}-${name}`;
  const fieldError = (name: SubscriptionDraftField) =>
    errors[name] && (
      <FieldError id={fieldId(`${name}-error`)} errors={[{ message: errors[name] }]} />
    );
  function selectContent() {
    form.setFieldValue("events", ["content"]);
    form.setFieldValue("taskStatus", null);
    form.setFieldValue("changedFields", []);
  }
  return {
    fields: { form, draft, pending, fieldId, fieldError },
    errors,
    selectContent,
    projectId,
    configuration,
    eligible,
  };
}

type SubscriptionForm = ReturnType<typeof useSubscriptionForm>["fields"];

const tasksOnly = (types: SubscriptionDraft["recordTypes"]) =>
  types.length === 1 && types[0] === "task";

function SubscriptionScopeFields({ form, draft, pending, fieldId, fieldError }: SubscriptionForm) {
  const apps = useOrganizationApps();
  const types = subscribableTypes.filter((type) => apps.entityEnabled(type));
  return (
    <FieldSet>
      <FieldLegend>Listen to</FieldLegend>
      <SegmentedControl
        aria-label="Listen to"
        value={draft.scope}
        options={scopeOptions}
        disabled={pending}
        onValueChange={(scope) => {
          form.setFieldValue("scope", scope);
          form.setFieldValue("recordId", "");
          form.setFieldValue("conversationId", "");
          form.setFieldValue("threadId", "");
          form.setFieldValue("taskStatus", null);
          form.setFieldValue("taskVariant", null);
          form.setFieldValue("changedFields", []);
        }}
      />
      {draft.scope === "type" && (
        <div role="group" aria-label="Record types" className="grid min-w-0 gap-2 sm:grid-cols-2">
          {types.map((type) => (
            <Field key={type} orientation="horizontal">
              <Checkbox
                id={fieldId(`type-${type}`)}
                checked={draft.recordTypes.includes(type)}
                onCheckedChange={(checked) => {
                  const next = toggle(draft.recordTypes, type, checked === true);
                  form.setFieldValue("recordTypes", next);
                  if (!tasksOnly(next)) form.setFieldValue("taskStatus", null);
                }}
              />
              <FieldContent>
                <FieldLabel htmlFor={fieldId(`type-${type}`)}>
                  {recordTypes[type].plural}
                </FieldLabel>
              </FieldContent>
            </Field>
          ))}
        </div>
      )}
      {draft.scope === "conversation" && (
        <SubscriptionConversationPicker
          value={draft.conversationId}
          disabled={pending}
          onChange={(conversationId) => {
            form.setFieldValue("conversationId", conversationId);
            form.setFieldValue("threadId", "");
          }}
        />
      )}
      {(draft.scope === "record" || draft.scope === "container") && (
        <RecordPicker
          key={draft.scope}
          kinds={draft.scope === "record" ? subscribableRecordKinds : subscribableContainerKinds}
          label={draft.scope === "record" ? "Record" : containerLabel}
          value={draft.recordId}
          disabled={pending}
          onChange={(recordId) => {
            form.setFieldValue("recordId", recordId);
            form.setFieldValue("taskVariant", null);
          }}
        />
      )}
      {fieldError("record")}
      {fieldError("conversation")}
      {fieldError("recordTypes")}
    </FieldSet>
  );
}

export function SubscriptionEditor(props: SubscriptionEditorProps) {
  const { agentName, editing, pending, error, onCancel, onRestoreFocus } = props;
  const { fields, errors, projectId, configuration, eligible, selectContent } =
    useSubscriptionForm(props);
  const { form, draft, fieldId } = fields;
  let warningSource: "follow" | "instruction" | "watch" = "follow";
  if (draft.standing !== undefined) warningSource = draft.standing ? "instruction" : "watch";
  return (
    <FormDialog
      title={editing ? `Edit ${subscriptionName(editing)}` : "New subscription"}
      description={
        editing
          ? null
          : `${agentName} hears about the changes you choose and handles them in the background.`
      }
      saveLabel={editing ? "Save" : "Create subscription"}
      size="lg"
      pending={pending}
      error={error}
      onClose={onCancel}
      onRestoreFocus={onRestoreFocus}
      onSubmit={() => void form.handleSubmit()}
    >
      {!editing && <SubscriptionScopeFields {...fields} />}
      {(projectId || draft.taskVariant) && (
        <SubscriptionTaskVariant
          configuration={configuration.data}
          unavailable={configuration.isError || !eligible}
          value={draft.taskVariant}
          disabled={pending}
          error={errors.taskVariant}
          onChange={(selection) => {
            form.setFieldValue("taskVariant", selection);
            if (selection) selectContent();
          }}
        />
      )}
      {draft.scope === "conversation" && (
        <TextField
          id={fieldId("thread")}
          label="Thread root message ID (optional)"
          value={draft.threadId}
          disabled={pending}
          error={errors.thread}
          description={
            draft.standing
              ? "Leave empty to run on every new message. Enter a root message ID to run only on replies in that thread."
              : "Leave empty to watch the whole conversation. A root message ID limits it to that message and its replies, not where it reports."
          }
          onChange={(value) => form.setFieldValue("threadId", value)}
        />
      )}
      {hasEventChoice(draft.scope) && (
        <SubscriptionEventFields
          {...fields}
          invalid={!!errors.events}
          selectContent={selectContent}
          table={editing?.scopeRecord?.entityType === "table"}
        />
      )}
      <TextField
        id={fieldId("instructions")}
        label="What should it do?"
        multiline
        rows={4}
        maxLength={subscriptionLimits.instructions}
        placeholder="For example: Summarize what changed and suggest a next step."
        value={draft.instructions}
        error={errors.instructions}
        onChange={(value) => form.setFieldValue("instructions", value)}
      />
      <SourceWarning source={warningSource} />
      {draft.standing !== undefined && (
        <Field orientation="horizontal">
          <FieldContent>
            <FieldLabel htmlFor={fieldId("standing")}>Standing instruction</FieldLabel>
            <FieldDescription>
              Keep matching events queued while background activity is paused. The instructions
              describe what to do when work resumes.
            </FieldDescription>
          </FieldContent>
          <Switch
            id={fieldId("standing")}
            checked={draft.standing}
            onCheckedChange={(value) => form.setFieldValue("standing", value)}
          />
        </Field>
      )}
    </FormDialog>
  );
}

function SubscriptionEventFields({
  form,
  draft,
  invalid,
  pending,
  fieldId,
  fieldError,
  selectContent,
  table,
}: SubscriptionForm & { table: boolean; invalid: boolean; selectContent: () => void }) {
  const canFilterTaskStatus =
    draft.events.includes("progress") &&
    draft.standing !== undefined &&
    (draft.scope !== "type" || tasksOnly(draft.recordTypes));
  const contentOnly = !!draft.taskVariant || !!draft.actions?.length;
  const locked = pending || draft.taskStatus !== null || contentOnly;
  return (
    <FieldSet data-invalid={invalid}>
      <FieldLegend>Changes to hear about</FieldLegend>
      {table && (
        <SelectField
          label="Row changes"
          value={draft.actions?.length === 2 ? "both" : (draft.actions?.[0] ?? "")}
          options={
            [
              { value: "", label: "Use selected events" },
              { value: "row_created", label: "Row added" },
              { value: "row_updated", label: "Row updated" },
              { value: "both", label: "Row added or updated" },
            ] as const
          }
          disabled={pending}
          onChange={(action) => {
            if (!action) return form.setFieldValue("actions", []);
            selectContent();
            form.setFieldValue(
              "actions",
              action === "both" ? ["row_created", "row_updated"] : [action],
            );
          }}
        />
      )}
      <div className="grid min-w-0 gap-x-6 gap-y-3 sm:grid-cols-2">
        {eventGroups.map((group) => (
          <Field key={group} orientation="horizontal">
            <Checkbox
              id={fieldId(`event-${group}`)}
              checked={draft.events.includes(group)}
              disabled={locked}
              onCheckedChange={(checked) => {
                if (group === "content" && !checked) form.setFieldValue("changedFields", []);
                form.setFieldValue(
                  "events",
                  toggle<EventGroup>(draft.events, group, checked === true),
                );
              }}
            />
            <FieldContent>
              <FieldLabel htmlFor={fieldId(`event-${group}`)}>{eventGroupLabels[group]}</FieldLabel>
              <FieldDescription>{eventDescriptions[group]}</FieldDescription>
            </FieldContent>
          </Field>
        ))}
      </div>
      {fieldError("events")}
      {canFilterTaskStatus && (
        <SelectField
          label="Only when a task changes to"
          value={draft.taskStatus ?? ("" as const)}
          options={[{ value: "", label: "Use selected events" }, ...taskStatusOptions]}
          disabled={pending}
          onChange={(status) => {
            form.setFieldValue("taskStatus", status || null);
            if (status) {
              form.setFieldValue("events", ["progress"]);
              form.setFieldValue("changedFields", []);
            }
          }}
        />
      )}
      {draft.events.includes("content") && !contentOnly && (
        <SubscriptionFields
          value={draft.changedFields}
          onChange={(fields) => form.setFieldValue("changedFields", fields)}
          disabled={pending}
        />
      )}
    </FieldSet>
  );
}
