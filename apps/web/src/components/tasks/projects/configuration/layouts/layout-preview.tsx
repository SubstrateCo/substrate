import type { RecordVariant } from "@substrate/contracts/objects/variants";
import { taskStatusValues } from "@substrate/contracts/tasks";
import type { ProjectTaskConfiguration, TaskField } from "@substrate/contracts/tasks/configuration";
import {
  taskLayoutItemValues,
  type TaskLayout,
  type TaskLayoutSection,
} from "@substrate/contracts/tasks/layouts";

import { useContext, useState, type ReactNode } from "react";

import { TaskDescription } from "../../../detail/task-description";
import { TaskPriorityIcon } from "../../../task-cues/task-priority-icon";
import { TaskStatusIcon } from "../../../task-cues/task-status-icon";
import { UnavailableTaskFields } from "../unavailable-fields";
import { nativeLayoutItems } from "./layout-editing";
import {
  sampleFieldValue,
  sampleItemHasContent,
  sampleTaskContent,
  type SampleContentMode,
} from "./layout-samples";
import { NotSet, Property, PropertyList, RecordSection } from "@/components/layout/record-section";
import { PersonAvatar } from "@/components/people/person-avatar";
import { RecordDescription } from "@/components/records/detail/record-description";
import { DateProperty } from "@/components/records/properties/date-property";
import { orderedTaskFields } from "@/components/tasks/configured/field-order";
import { TaskConfiguredLayout } from "@/components/tasks/detail/task-layout";
import { TaskLabelPicker } from "@/components/tasks/labels/task-labels";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Heading } from "@/components/ui/heading";
import { Item, ItemContent, ItemDescription, ItemMedia, ItemTitle } from "@/components/ui/item";
import { ChevronDown, FileText, Link2, MessageSquareText } from "lucide-react";

export function LayoutPreview({
  layout,
  configuration,
  variant,
  mode = "populated",
}: {
  layout: TaskLayout;
  configuration: ProjectTaskConfiguration;
  variant?: RecordVariant;
  mode?: SampleContentMode;
}) {
  const unavailable = useContext(UnavailableTaskFields);
  const mentioned = new Set(
    configuration.catalog.variants.flatMap((item) => item.fields.map((field) => field.fieldId)),
  );
  const ids = [
    ...nativeLayoutItems.map((item) => item.id),
    ...orderedTaskFields(configuration.fields, variant?.fields)
      .filter(
        (field) =>
          !mentioned.has(field.id) || variant?.fields.some((item) => item.fieldId === field.id),
      )
      .map((field) => field.id),
  ].filter((id) => !unavailable.has(id) && sampleItemHasContent(id, mode));
  return (
    <TaskConfiguredLayout
      layout={layout}
      items={Object.fromEntries(
        ids.map((id) => [
          id,
          <TaskLayoutSampleBlock
            key={`${id}:${mode}`}
            id={id}
            configuration={configuration}
            variant={variant}
            mode={mode}
          />,
        ]),
      )}
    />
  );
}

export function TaskLayoutSampleBlock({
  id,
  configuration,
  variant,
  mode = "populated",
  editing = false,
}: {
  id: TaskLayoutSection["items"][number];
  configuration: ProjectTaskConfiguration;
  variant?: RecordVariant;
  mode?: SampleContentMode;
  editing?: boolean;
}) {
  const unavailable = useContext(UnavailableTaskFields);
  if (unavailable.has(id)) return editing ? <EmptySampleBlock name="Unavailable field" /> : null;
  const name = nativeLayoutItems.find((item) => item.id === id)?.name ?? "Unavailable field";
  if (!sampleItemHasContent(id, mode)) return editing ? <EmptySampleBlock name={name} /> : null;
  const field = configuration.fields.find((candidate) => candidate.id === id);
  if (field) {
    const definition = variant?.fields.find((candidate) => candidate.fieldId === field.id);
    const mentioned = configuration.catalog.variants.some((item) =>
      item.fields.some((candidate) => candidate.fieldId === id),
    );
    if (mentioned && !definition)
      return editing ? (
        <EmptySampleBlock name={field.name} note="Not used by this task type" />
      ) : null;
    const generated = sampleFieldValue(field.type, mode, configuration.fields.indexOf(field));
    const value = mode === "populated" ? (definition?.defaultValue ?? generated) : generated;
    return <SampleField field={field} value={value} />;
  }
  if (id === "status") {
    const lifecycle = configuration.catalog.lifecycles.find(
      (candidate) => candidate.id === variant?.lifecycleId,
    );
    const state = lifecycle?.states.find((candidate) => candidate.id === lifecycle.initialStateId);
    const category =
      taskStatusValues.find((candidate) => candidate === state?.category) ?? "in_progress";
    return (
      <SampleProperty name="Status">
        <TaskStatusIcon status={category} />
        {state?.name ?? "In progress"}
      </SampleProperty>
    );
  }
  const nativeId = taskLayoutItemValues.find((item) => item === id) ?? "links";
  return <NativeSample id={nativeId} name={name} mode={mode} />;
}

function SampleField({
  field,
  value,
}: {
  field: TaskField;
  value: ReturnType<typeof sampleFieldValue>;
}) {
  let content: ReactNode;
  if (value === undefined) content = <NotSet />;
  else if (field.type === "boolean")
    content = <Checkbox checked={value === true} disabled aria-label={field.name} />;
  else content = String(value);
  return (
    <PropertyList>
      {field.type === "text" ? (
        <div className="grid min-w-0 gap-1">
          <dt className="text-xs wrap-anywhere text-muted-foreground">{field.name}</dt>
          <dd className="min-w-0 text-sm wrap-anywhere whitespace-pre-wrap">{content}</dd>
        </div>
      ) : (
        <Property label={field.name}>{content}</Property>
      )}
    </PropertyList>
  );
}

type NativeSampleProps = {
  id: (typeof taskLayoutItemValues)[number];
  name: string;
  mode: SampleContentMode;
};

function NativeSample({ id, name, mode }: NativeSampleProps) {
  const unavailable = useContext(UnavailableTaskFields);
  const sample = sampleTaskContent[mode];
  if (id === "assignee")
    return (
      <SampleProperty name="Assignee">
        {sample.assignee ? (
          <>
            <PersonAvatar name={sample.assignee} size="xs" />
            {sample.assignee}
          </>
        ) : (
          <NotSet />
        )}
      </SampleProperty>
    );
  if (id === "priority")
    return (
      <SampleProperty name="Priority">
        <TaskPriorityIcon priority={mode === "empty" ? "none" : "high"} />
        {mode === "empty" ? "No priority" : "High"}
      </SampleProperty>
    );
  if (id === "dueDate")
    return (
      <PropertyList>
        <Property label="Due date">
          <DateProperty label="Due date" value={mode === "empty" ? null : "2027-01-15"} />
        </Property>
      </PropertyList>
    );
  if (id === "labels") return <SampleLabels mode={mode} />;
  if (id === "description") return <SampleDescription description={sample.description} />;
  if (id === "subtasks")
    return (
      <RecordSection title="Subtasks" count={unavailable.has("status") ? undefined : "1/2"}>
        <SampleTaskRow completed title="Review release notes" />
        <SampleTaskRow title={sample.subtask} />
      </RecordSection>
    );
  if (id === "blockers")
    return (
      <RecordSection title="Blocked by">
        <SampleTaskRow title="Approve the release plan" />
      </RecordSection>
    );
  return <SampleReference id={id} name={name} mode={mode} />;
}

function SampleLabels({ mode }: { mode: SampleContentMode }) {
  return (
    <Collapsible defaultOpen={false} asChild>
      <div className="grid min-w-0 gap-2">
        <div className="-ml-2 grid w-fit justify-self-start">
          <CollapsibleTrigger asChild>
            <Button type="button" variant="disclosure" size="xs">
              {mode === "empty" ? "Labels" : "Labels · 2"}
              <ChevronDown aria-hidden="true" />
            </Button>
          </CollapsibleTrigger>
        </div>
        <CollapsibleContent>
          <TaskLabelPicker
            labels={[
              {
                id: "release",
                name: mode === "long" ? "Regional customer support readiness" : "Release",
                color: "var(--muted-foreground)",
              },
              {
                id: "product",
                name: mode === "long" ? "International product release" : "Product",
                color: "var(--muted-foreground)",
              },
            ]}
            value={mode === "empty" ? [] : ["release", "product"]}
          />
        </CollapsibleContent>
      </div>
    </Collapsible>
  );
}

function SampleReference({ id, name, mode }: NativeSampleProps) {
  const sample = sampleTaskContent[mode];
  if (id === "discussion")
    return (
      <RecordSection title="Discussion">
        <Item size="xs" alignment="start" wrap="never">
          <ItemMedia>
            <PersonAvatar name={sample.assignee} size="xs" />
          </ItemMedia>
          <ItemContent>
            <ItemTitle>{sample.assignee}</ItemTitle>
            <p className="text-sm/relaxed wrap-anywhere">{sample.discussion}</p>
          </ItemContent>
        </Item>
      </RecordSection>
    );
  let Icon = Link2;
  let title = "Launch plan";
  let description = "Project · Product release";
  if (id === "attachments" || id === "sourceAttachments") {
    Icon = FileText;
    title = sample.fileName;
    description = "PDF · 248 KB";
  } else if (id === "context") {
    Icon = MessageSquareText;
    title = "Product launch planning";
    description = "Team discussion · 3 replies";
  }
  return (
    <RecordSection title={name}>
      <Item size="xs" wrap="never">
        <ItemMedia variant="icon">
          <Icon aria-hidden="true" />
        </ItemMedia>
        <ItemContent>
          <ItemTitle>{title}</ItemTitle>
          <ItemDescription>{description}</ItemDescription>
        </ItemContent>
      </Item>
    </RecordSection>
  );
}

function SampleProperty({ name, children }: { name: string; children: ReactNode }) {
  return (
    <PropertyList>
      <Property label={name}>
        <span className="flex min-w-0 flex-wrap items-center gap-2">{children}</span>
      </Property>
    </PropertyList>
  );
}

function EmptySampleBlock({ name, note }: { name: string; note?: string }) {
  return (
    <div
      className="grid min-h-16 content-center gap-1 px-3 py-2"
      data-testid="task-layout-empty-block"
    >
      <Heading level={4} variant="label">
        {name}
      </Heading>
      {note && <p className="text-xs text-muted-foreground">{note}</p>}
    </div>
  );
}

function SampleTaskRow({ title, completed = false }: { title: string; completed?: boolean }) {
  const unavailable = useContext(UnavailableTaskFields);
  return (
    <Item size="xs" wrap="never">
      {!unavailable.has("status") && (
        <ItemMedia variant="icon">
          <TaskStatusIcon status={completed ? "completed" : "not_started"} />
        </ItemMedia>
      )}
      <ItemContent>
        <span className="text-sm wrap-anywhere">{title}</span>
      </ItemContent>
    </Item>
  );
}

function SampleDescription({ description }: { description: string }) {
  const [open, setOpen] = useState(false);
  if (description.length <= 400) return <TaskDescription description={description} />;
  return (
    <RecordSection title="Description">
      <Collapsible open={open} onOpenChange={setOpen}>
        <div className="grid gap-2">
          {!open && (
            <RecordDescription description={description.split("\n\n")[0]} copyable={false} />
          )}
          <CollapsibleContent>
            <RecordDescription description={description} copyable={false} />
          </CollapsibleContent>
          <div className="-ml-2 grid w-fit justify-self-start">
            <CollapsibleTrigger asChild>
              <Button type="button" variant="disclosure" size="xs">
                {open ? "Show less" : "Show full description"}
                <ChevronDown aria-hidden="true" />
              </Button>
            </CollapsibleTrigger>
          </div>
        </div>
      </Collapsible>
    </RecordSection>
  );
}
