import { startupInstructions } from "@substrate/contracts/agent-tools";
import type { AgentConfiguration, SaveAgentInput } from "@substrate/contracts/agents";
import { saveAgentInput } from "@substrate/contracts/agents";
import { harnessInstructionsFiles, type HarnessKind } from "@substrate/contracts/harness-runtime";

import { revalidateLogic, useForm } from "@tanstack/react-form";

import { useId, type ReactNode } from "react";

import { HarnessInstaller } from "@/components/agents/install/harness-installer";
import { HarnessAvailability } from "@/components/agents/model-picker/harness-availability";
import { ModelPicker } from "@/components/agents/model-picker/model-picker";
import { HarnessAccount } from "@/components/agents/sign-in/harness-account";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import type { FormDialogEditor } from "@/components/feedback/dialogs/form-dialog";
import { UnsavedChangesGuard } from "@/components/feedback/unsaved/unsaved-changes-guard";
import { FormTextField } from "@/components/forms/form-text-field";
import {
  SettingsCard,
  SettingsDetail,
  SettingsFooter,
  SettingsToggle,
} from "@/components/layout/settings-section";
import { CodeBlock, CodeBlockContent } from "@/components/ui/code-block";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field";
import { Heading } from "@/components/ui/heading";
import { Input } from "@/components/ui/input";
import { Pressable } from "@/components/ui/pressable";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { cn } from "cn";
import { ChevronRight } from "lucide-react";
import { z } from "zod";

const agentFields = saveAgentInput.extend({
  name: z
    .string()
    .trim()
    .min(1, "Enter an agent name.")
    .max(200, "Use an agent name of 200 characters or fewer."),
});

function definitionChanged(values: SaveAgentInput, saved: SaveAgentInput) {
  return (
    values.name !== saved.name ||
    values.harness !== saved.harness ||
    (values.model ?? undefined) !== (saved.model ?? undefined) ||
    (values.memoryModel ?? undefined) !== (saved.memoryModel ?? undefined) ||
    values.instructions !== saved.instructions ||
    (values.maxConcurrentTurns ?? 3) !== (saved.maxConcurrentTurns ?? 3) ||
    (values.substrateGuide ?? true) !== (saved.substrateGuide ?? true)
  );
}

function ModelField({
  id,
  agentId,
  harness,
  model,
  disabled,
  memory,
  onChange,
}: {
  id: string;
  agentId?: string;
  harness: HarnessKind;
  model: string | undefined;
  disabled: boolean;
  memory?: boolean;
  onChange: (harness: HarnessKind, model: string | undefined) => void;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  return (
    <HarnessInstaller>
      {(install) => (
        <HarnessAccount agentId={agentId} harness={harness}>
          {(signIn) => (
            <>
              <ModelPicker
                key={`${userId}/${organizationId}`}
                id={id}
                agentId={agentId}
                harness={harness}
                model={model}
                memory={memory}
                disabled={disabled}
                onSignIn={signIn}
                onInstall={install}
                onChange={onChange}
              />
              {!memory && <HarnessAvailability harness={harness} onInstall={install} />}
            </>
          )}
        </HarnessAccount>
      )}
    </HarnessInstaller>
  );
}

function StartupInstructions({
  harness,
  name,
  agentId,
}: {
  harness: HarnessKind;
  name: string;
  agentId?: string;
}) {
  const { organizationId } = useWorkspaceScope();
  const text = startupInstructions({
    harness,
    name: name.trim() || "Your agent’s name",
    id: agentId ?? "Assigned when saved",
    organizationId,
  }).trimEnd();
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className="grid gap-3">
      <div className="space-y-1">
        <Heading level={4} variant="inherit" id={titleId} className="sr-only">
          Substrate instructions
        </Heading>
        <p className="text-xs text-muted-foreground">
          Written with your additional instructions to a managed block in{" "}
          {harnessInstructionsFiles[harness]}. Substrate refreshes that block when a session opens
          and keeps the rest of the file.
        </p>
      </div>
      <CodeBlock size="sm" variant="muted">
        <CodeBlockContent wrap className="max-h-64">
          {text}
        </CodeBlockContent>
      </CodeBlock>
    </section>
  );
}

export function AgentForm({
  agent,
  pending,
  renderCreate,
  onSave,
  error: saveError,
  onResetError,
}: {
  agent?: AgentConfiguration;
  pending: boolean;
  renderCreate?: (editor: FormDialogEditor) => ReactNode;
  onSave: (input: SaveAgentInput, options: { onSuccess: () => void }) => void;
  error?: Error | null;
  onResetError?: () => void;
}) {
  const error = saveError
    ? actionErrorMessage(saveError, "We couldn’t save this agent. Try again.")
    : undefined;
  const formId = useId();
  const instructionsId = useId();
  const defaultValues: SaveAgentInput = agent
    ? {
        id: agent.id,
        name: agent.name,
        instructions: agent.instructions,
        harness: agent.harness,
        model: agent.model,
        memoryModel: agent.memoryModel,
        maxConcurrentTurns: agent.maxConcurrentTurns,
        enabled: agent.enabled,
        disabledApps: agent.disabledApps,
        substrateGuide: agent.substrateGuide,
      }
    : {
        name: "",
        instructions: "",
        harness: "opencode",
        model: undefined,
        enabled: true,
        maxConcurrentTurns: 3,
        disabledApps: [],
        substrateGuide: true,
      };
  const form = useForm({
    defaultValues,
    validationLogic: revalidateLogic({
      mode: agent ? "blur" : "submit",
      modeAfterSubmission: "change",
    }),
    validators: { onDynamic: agentFields },
    onSubmit: ({ value }) => {
      if (pending) return;
      // Run settings and apps save on their own pages, so the form keeps their saved values.
      const input = agent
        ? { ...value, enabled: agent.enabled, disabledApps: agent.disabledApps }
        : value;
      onSave(agentFields.parse(input), { onSuccess: () => form.reset(input) });
    },
  });
  return (
    <form.Subscribe
      selector={(state) =>
        [state.isSubmitting, !!agent && definitionChanged(state.values, defaultValues)] as const
      }
    >
      {([isSubmitting, dirty]) => {
        const busy = pending || isSubmitting;
        const nameField = (
          <form.Field name="name">
            {(field) => (
              <FormTextField
                field={field}
                id={`${formId}-name`}
                label="Agent name"
                fieldClassName="min-w-0"
                form={formId}
                required
                maxLength={200}
                placeholder="For example: Release helper"
              />
            )}
          </form.Field>
        );
        const modelField = (
          <form.Subscribe selector={(state) => [state.values.harness, state.values.model] as const}>
            {([harness, model]) => (
              <div className="grid min-w-0 gap-2">
                <ModelField
                  id={`${formId}-model`}
                  agentId={agent?.id}
                  harness={harness}
                  model={model}
                  disabled={busy}
                  onChange={(nextHarness, nextModel) => {
                    if (nextHarness !== harness) form.setFieldValue("memoryModel", undefined);
                    form.setFieldValue("harness", nextHarness);
                    form.setFieldValue("model", nextModel);
                  }}
                />
              </div>
            )}
          </form.Subscribe>
        );
        const memoryModelField = (
          <form.Subscribe
            selector={(state) => [state.values.harness, state.values.memoryModel] as const}
          >
            {([harness, model]) => (
              <Field>
                <FieldLabel htmlFor={`${formId}-memory-model`}>Memory model</FieldLabel>
                <ModelField
                  id={`${formId}-memory-model`}
                  agentId={agent?.id}
                  harness={harness}
                  model={model}
                  memory
                  disabled={busy}
                  onChange={(_harness, value) => form.setFieldValue("memoryModel", value)}
                />
                {!agent && (
                  <FieldDescription>
                    The model it uses to review and organize its memory.
                  </FieldDescription>
                )}
              </Field>
            )}
          </form.Subscribe>
        );
        const instructionsField = (
          <form.Subscribe
            selector={(state) =>
              [state.values.harness, state.values.name, state.values.substrateGuide] as const
            }
          >
            {([harness, name, guide]) => (
              <form.Field name="instructions">
                {(field) => {
                  const invalid = !field.state.meta.isValid;
                  return (
                    <div className="grid gap-3">
                      <Field data-invalid={invalid}>
                        <FieldLabel htmlFor={instructionsId}>
                          {agent
                            ? "Additional instructions (optional)"
                            : "What should it help with? (optional)"}
                        </FieldLabel>
                        <Textarea
                          id={instructionsId}
                          placeholder="For example: Review releases and summarize risks."
                          className={cn("max-h-128", agent ? "min-h-32" : "min-h-24")}
                          maxLength={100000}
                          value={field.state.value}
                          onBlur={field.handleBlur}
                          onChange={(event) => {
                            field.handleChange(event.target.value);
                            if (!field.state.meta.isValid) void field.validate("blur");
                          }}
                          aria-invalid={invalid}
                          aria-describedby={invalid ? `${instructionsId}-error` : undefined}
                        />
                        {invalid && (
                          <FieldError
                            id={`${instructionsId}-error`}
                            errors={field.state.meta.errors}
                          />
                        )}
                      </Field>
                      {(guide ?? true) && (
                        <Collapsible asChild>
                          <div className="group/rules">
                            <CollapsibleTrigger asChild>
                              <Pressable className="flex w-full items-center gap-2 rounded-md py-2 text-sm text-muted-foreground select-none hover:text-foreground">
                                <ChevronRight
                                  aria-hidden="true"
                                  className="size-4 shrink-0 transition-transform duration-150 ease-out group-data-[state=open]/rules:rotate-90 motion-reduce:transition-none"
                                />
                                Built-in rules
                              </Pressable>
                            </CollapsibleTrigger>
                            <CollapsibleContent>
                              <div className="max-h-64 overflow-y-auto rounded-lg bg-inset p-3">
                                <StartupInstructions
                                  harness={harness}
                                  name={name}
                                  agentId={agent?.id}
                                />
                              </div>
                            </CollapsibleContent>
                          </div>
                        </Collapsible>
                      )}
                    </div>
                  );
                }}
              </form.Field>
            )}
          </form.Subscribe>
        );
        const concurrencyField = (
          <form.Field name="maxConcurrentTurns">
            {(field) => (
              <Field>
                <FieldLabel htmlFor={`${formId}-concurrency`}>Max concurrent turns</FieldLabel>
                <Input
                  id={`${formId}-concurrency`}
                  type="number"
                  min={1}
                  max={3}
                  step={1}
                  value={field.state.value ?? 3}
                  onBlur={field.handleBlur}
                  onChange={(event) => field.handleChange(event.target.valueAsNumber)}
                  aria-invalid={!field.state.meta.isValid}
                  aria-describedby={`${formId}-concurrency-description`}
                />
                <FieldDescription id={`${formId}-concurrency-description`}>
                  Run 1–3 turns at once across conversations and memory reviews. Each conversation
                  runs one turn at a time. The desktop runs at most 3 turns in total. Lowering this
                  limit lets current turns finish.
                </FieldDescription>
                <FieldError errors={field.state.meta.errors} />
              </Field>
            )}
          </form.Field>
        );
        const guideField = (
          <form.Field name="substrateGuide">
            {(field) => (
              <Field orientation="horizontal" className="items-center">
                <FieldContent>
                  <FieldLabel htmlFor={`${formId}-guide`}>Substrate guide</FieldLabel>
                  <FieldDescription>
                    Adds Substrate’s workspace guide before its instructions. Turn it off if the
                    folder it works in has its own instructions.
                  </FieldDescription>
                </FieldContent>
                <Switch
                  id={`${formId}-guide`}
                  checked={field.state.value ?? true}
                  disabled={busy}
                  onCheckedChange={field.handleChange}
                />
              </Field>
            )}
          </form.Field>
        );
        const footer = (
          <SettingsFooter
            dirty={dirty}
            pending={busy}
            error={error}
            form={formId}
            onDiscard={() => {
              form.reset();
              onResetError?.();
            }}
          />
        );
        const submit = () => {
          if (!busy) return form.handleSubmit();
        };

        if (!agent)
          return renderCreate?.({
            formId,
            pending: busy,
            error,
            onSubmit: submit,
            fields: (
              <>
                {nameField}
                <Field>
                  <FieldLabel htmlFor={`${formId}-model`}>Model</FieldLabel>
                  {modelField}
                  <FieldDescription>
                    The model it thinks with. Leave the default if you’re not sure.
                  </FieldDescription>
                </Field>
                {memoryModelField}
                {concurrencyField}
                {instructionsField}
                {guideField}
              </>
            ),
          });

        return (
          <div className="min-w-0">
            <form
              id={formId}
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                void submit();
              }}
            />
            <UnsavedChangesGuard
              dirty={dirty}
              description="Your changes to this agent’s name, model, or instructions aren’t saved."
              name={`Agent settings: ${agent.name}`}
              shouldBlock={({ next }) =>
                next.routeId !== "/_authenticated/_frame/_workspace/agents" ||
                !(next.search.agentId === agent.id && next.search.settings === "overview")
              }
            />
            <SettingsCard label="Agent details" footer={(dirty || busy || error) && footer}>
              <fieldset disabled={busy} className="min-w-0 divide-y">
                <SettingsDetail
                  title="Name"
                  description="How this agent appears in your workspace."
                >
                  {nameField}
                </SettingsDetail>
                <SettingsDetail title="Model" description="The model it thinks with.">
                  <Field>
                    <FieldLabel htmlFor={`${formId}-model`}>Model</FieldLabel>
                    {modelField}
                  </Field>
                </SettingsDetail>
                <SettingsDetail
                  title="Memory model"
                  description="The model it uses to review and organize its memory."
                >
                  {memoryModelField}
                </SettingsDetail>
                <SettingsDetail
                  title="Capacity"
                  description="How much work this agent can run at once."
                >
                  {concurrencyField}
                </SettingsDetail>
                <SettingsDetail
                  title="Instructions"
                  description="Additional guidance for this agent’s work."
                >
                  {instructionsField}
                </SettingsDetail>
                <SettingsDetail
                  title="Workspace guide"
                  description="The built-in guide for working in Substrate."
                >
                  <form.Field name="substrateGuide">
                    {(field) => (
                      <SettingsToggle
                        id={`${formId}-guide`}
                        label="Substrate guide"
                        description="Turn it off if the folder it works in has its own instructions."
                        checked={field.state.value ?? true}
                        disabled={busy}
                        onCheckedChange={field.handleChange}
                      />
                    )}
                  </form.Field>
                </SettingsDetail>
              </fieldset>
            </SettingsCard>
          </div>
        );
      }}
    </form.Subscribe>
  );
}
