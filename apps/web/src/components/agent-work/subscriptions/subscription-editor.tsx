import { eventGroups, type EventGroup } from "@substrate/contracts/activity";
import { subscriptionLimits } from "@substrate/contracts/agent-work";
import { recordTypes, type EntityType } from "@substrate/contracts/records";

import { revalidateLogic, useForm, useSelector } from "@tanstack/react-form";

import { useId } from "react";

import { SourceWarning } from "../source-warning";
import { SubscriptionConversationPicker } from "./subscription-conversation-picker";
import { SubscriptionFields } from "./subscription-fields";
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
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useOrganizationApps } from "@/components/workspace/apps/organization-apps-context";
import {
  hasEventChoice,
  subscriptionDraftErrors,
  type CreatedScope,
  type SubscriptionDraft,
  type SubscriptionDraftField,
} from "@/lib/agent-work/subscriptions/draft";
import {
  eventGroupLabels,
  subscribableContainerKinds,
  subscribableRecordKinds,
  subscribableTypes,
} from "@/lib/agent-work/subscriptions/subscriptions";

const scopeOptions = [
  { value: "record", label: "One record" },
  { value: "container", label: "Everything in…" },
  { value: "type", label: "Record types" },
  { value: "conversation", label: "A conversation" },
] as const satisfies readonly { value: CreatedScope; label: string }[];

const eventDescriptions: Record<EventGroup, string> = {
  lifecycle: "Records created, archived or restored.",
  responsibility: "Changes to who is responsible.",
  progress: "Work moves to a different status or stage.",
  content: "Changes to record fields, such as dates or titles.",
  related: "Records or discussions linked or unlinked.",
  comments: "New messages in a record’s discussion.",
};

const containerLabel = new Intl.ListFormat("en-US", { type: "disjunction" }).format(
  subscribableContainerKinds.map((kind) => recordTypes[kind].label),
);

const toggle = <T,>(values: readonly T[], value: T, on: boolean) =>
  on ? [...values, value] : values.filter((item) => item !== value);

export function SubscriptionEditor({
  agentName,
  editing,
  initial,
  pending,
  error,
  onSave,
  onCancel,
  onRestoreFocus,
}: {
  agentName: string;
  /** The subscription to change, with what it listens to. Absent for a new subscription. */
  editing?: { name: string; instructions: string };
  initial: SubscriptionDraft;
  pending: boolean;
  error?: Error | string | null;
  onSave: (draft: SubscriptionDraft) => void;
  onCancel: () => void;
  onRestoreFocus: () => void;
}) {
  const id = useId();
  const apps = useOrganizationApps();
  const form = useForm({
    defaultValues: initial,
    validationLogic: revalidateLogic({ mode: "submit", modeAfterSubmission: "change" }),
    validators: {
      onDynamic: ({ value }) => {
        const errors = subscriptionDraftErrors(value, editing);
        return Object.keys(errors).length > 0 ? errors : undefined;
      },
    },
    onSubmit: ({ value }) => {
      if (!pending) onSave(value);
    },
  });
  const draft = useSelector(form.store, (state) => state.values);
  const errors = useSelector(form.store, (state) => state.errorMap.onDynamic) ?? {};
  const fieldId = (name: string) => `${id}-${name}`;
  const fieldError = (name: SubscriptionDraftField) =>
    errors[name] && (
      <FieldError id={fieldId(`${name}-error`)} errors={[{ message: errors[name] }]} />
    );
  const types = subscribableTypes.filter((type) => apps.entityEnabled(type));
  return (
    <FormDialog
      title={editing ? `Edit ${editing.name}` : "New subscription"}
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
      {!editing && (
        <FieldSet className="min-w-0">
          <FieldLegend variant="label">Listen to</FieldLegend>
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
              form.setFieldValue("changedFields", []);
            }}
          />
          {draft.scope === "type" && (
            <TypeChoices
              idPrefix={fieldId("type")}
              types={types}
              value={draft.recordTypes}
              onChange={(recordTypes) => {
                form.setFieldValue("recordTypes", recordTypes);
                if (recordTypes.length !== 1 || recordTypes[0] !== "task")
                  form.setFieldValue("taskStatus", null);
              }}
            />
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
              kinds={
                draft.scope === "record" ? subscribableRecordKinds : subscribableContainerKinds
              }
              label={draft.scope === "record" ? "Record" : containerLabel}
              value={draft.recordId}
              disabled={pending}
              onChange={(recordId) => form.setFieldValue("recordId", recordId)}
            />
          )}
          {fieldError("record")}
          {fieldError("conversation")}
          {fieldError("recordTypes")}
        </FieldSet>
      )}
      {draft.scope === "conversation" && (
        <Field data-invalid={!!errors.thread}>
          <FieldLabel htmlFor={fieldId("thread")}>Thread root message ID (optional)</FieldLabel>
          <Input
            id={fieldId("thread")}
            value={draft.threadId}
            disabled={pending}
            aria-invalid={errors.thread ? true : undefined}
            aria-describedby={fieldId(errors.thread ? "thread-error" : "thread-description")}
            onChange={(event) => form.setFieldValue("threadId", event.target.value)}
          />
          {errors.thread ? (
            fieldError("thread")
          ) : (
            <FieldDescription id={fieldId("thread-description")}>
              {draft.standing
                ? "Leave empty to run on every new message. Enter a root message ID to run only on replies in that thread."
                : "Leave empty to watch the whole conversation. A root message ID limits it to that message and its replies, not where it reports."}
            </FieldDescription>
          )}
        </Field>
      )}
      {hasEventChoice(draft.scope) && (
        <FieldSet className="min-w-0" data-invalid={!!errors.events}>
          <FieldLegend variant="label">Changes to hear about</FieldLegend>
          <div className="grid min-w-0 gap-x-6 gap-y-3 sm:grid-cols-2">
            {eventGroups.map((group) => (
              <Field key={group} orientation="horizontal">
                <Checkbox
                  id={fieldId(`event-${group}`)}
                  checked={draft.events.includes(group)}
                  disabled={pending || draft.taskStatus !== null}
                  onCheckedChange={(checked) => {
                    if (group === "content" && !checked) form.setFieldValue("changedFields", []);
                    form.setFieldValue(
                      "events",
                      toggle<EventGroup>(draft.events, group, checked === true),
                    );
                  }}
                />
                <FieldContent>
                  <FieldLabel htmlFor={fieldId(`event-${group}`)}>
                    {eventGroupLabels[group]}
                  </FieldLabel>
                  <FieldDescription>{eventDescriptions[group]}</FieldDescription>
                </FieldContent>
              </Field>
            ))}
          </div>
          {fieldError("events")}
          {draft.events.includes("progress") &&
            draft.standing !== undefined &&
            (draft.scope !== "type" ||
              (draft.recordTypes.length === 1 && draft.recordTypes[0] === "task")) && (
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
          {draft.events.includes("content") && (
            <SubscriptionFields
              value={draft.changedFields}
              onChange={(fields) => form.setFieldValue("changedFields", fields)}
              disabled={pending}
            />
          )}
        </FieldSet>
      )}
      <Field data-invalid={!!errors.instructions}>
        <FieldLabel htmlFor={fieldId("instructions")}>What should it do?</FieldLabel>
        <Textarea
          id={fieldId("instructions")}
          rows={4}
          maxLength={subscriptionLimits.instructions}
          placeholder="For example: Summarize what changed and suggest a next step."
          value={draft.instructions}
          aria-invalid={errors.instructions ? true : undefined}
          aria-describedby={errors.instructions ? fieldId("instructions-error") : undefined}
          onChange={(event) => form.setFieldValue("instructions", event.target.value)}
        />
        {fieldError("instructions")}
      </Field>
      {draft.standing && (
        <Field orientation="horizontal">
          <FieldContent>
            <FieldLabel htmlFor={fieldId("allowReport")}>
              Allow one report to the selected destination per batch
            </FieldLabel>
          </FieldContent>
          <Switch
            id={fieldId("allowReport")}
            checked={draft.allowReport ?? false}
            onCheckedChange={(value) => form.setFieldValue("allowReport", value)}
          />
        </Field>
      )}
      {draft.standing === undefined ? (
        <SourceWarning source="follow" />
      ) : (
        <SourceWarning source={draft.standing ? "instruction" : "watch"} />
      )}
      {draft.standing !== undefined && (
        <Field orientation="horizontal" className="items-center">
          <FieldContent>
            <FieldLabel htmlFor={fieldId("standing")}>Standing instruction</FieldLabel>
            <FieldDescription>
              Keep matching events queued while background activity is paused. The instructions
              describe what to do when work resumes.
            </FieldDescription>
          </FieldContent>
          <Switch
            id={fieldId("standing")}
            checked={draft.standing ?? false}
            onCheckedChange={(value) => form.setFieldValue("standing", value)}
          />
        </Field>
      )}
      <Field orientation="horizontal" className="items-center">
        <FieldContent>
          <FieldLabel htmlFor={fieldId("include-agents")}>
            {draft.scope === "conversation"
              ? "Also hear messages from other agents"
              : "Also hear changes made by other agents"}
          </FieldLabel>
          <FieldDescription>
            Only standing instructions can run on another agent’s updates. {agentName} never hears
            its own changes.
          </FieldDescription>
        </FieldContent>
        <Switch
          id={fieldId("include-agents")}
          checked={draft.includeAgents}
          disabled={!draft.standing}
          onCheckedChange={(includeAgents) => form.setFieldValue("includeAgents", includeAgents)}
        />
      </Field>
    </FormDialog>
  );
}

function TypeChoices({
  idPrefix,
  types,
  value,
  onChange,
}: {
  idPrefix: string;
  types: readonly EntityType[];
  value: readonly EntityType[];
  onChange: (types: EntityType[]) => void;
}) {
  return (
    <div role="group" aria-label="Record types" className="grid min-w-0 gap-2 sm:grid-cols-2">
      {types.map((type) => (
        <Field key={type} orientation="horizontal">
          <Checkbox
            id={`${idPrefix}-${type}`}
            checked={value.includes(type)}
            onCheckedChange={(checked) => onChange(toggle(value, type, checked === true))}
          />
          <FieldContent>
            <FieldLabel htmlFor={`${idPrefix}-${type}`}>{recordTypes[type].plural}</FieldLabel>
          </FieldContent>
        </Field>
      ))}
    </div>
  );
}
