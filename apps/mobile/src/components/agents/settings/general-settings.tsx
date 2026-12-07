import type { SaveAgentInput } from "@substrate/contracts/agents";
import { agentFields } from "@substrate/contracts/agents/presentation/agent-fields";
import { harnessLabel } from "@substrate/contracts/agents/presentation/harness-meta";
import {
  defaultModelLabel,
  sameModelLabel,
} from "@substrate/contracts/agents/presentation/new-agent-steps";
import type { HarnessKind } from "@substrate/contracts/harness-runtime";

import { useState, type ReactNode } from "react";
import { ScrollView, View } from "react-native";

import { ModelDesktopNote, RuntimeChoice } from "../runtime-choice";
import { PendingButton } from "@/components/agent-work/pending-button";
import { KeyboardAvoidingView, keyboardDismissProps } from "@/components/messaging/shared/keyboard";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import type { AgentConfig } from "@/features/agents/api";
import { useAgentMutations } from "@/features/agents/mutations";
import { SelectField, SwitchField, TextField } from "@/features/records/ui/fields";
import { ConfirmSheet } from "@/features/records/ui/sheet";
import { MutationError } from "@/features/records/ui/states";
import { captureToast } from "@/lib/toast";
import type { QueryScope } from "@/queries/keys";

function Detail({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <View className="gap-2 border-b border-border py-4">
      <Text className="text-sm font-medium" accessibilityRole="header">
        {title}
      </Text>
      {description ? <Text className="text-xs text-muted-foreground">{description}</Text> : null}
      {children}
    </View>
  );
}

function definitionOf(agent: AgentConfig): SaveAgentInput {
  return {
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
  };
}

/** A saved model, or the default. A phone cannot list the harness's other models. */
function ModelField({
  label,
  harness,
  model,
  memory = false,
  disabled,
  onChange,
}: {
  label: string;
  harness: HarnessKind;
  model?: string;
  memory?: boolean;
  disabled: boolean;
  onChange: (model: string | undefined) => void;
}) {
  const fallback = memory ? sameModelLabel : defaultModelLabel;
  const choices = [
    {
      value: "default",
      label: fallback,
      description: memory ? undefined : `${harnessLabel(harness)} picks its own default`,
    },
    ...(model ? [{ value: model, label: model, description: harnessLabel(harness) }] : []),
  ];
  return (
    <SelectField
      label={label}
      value={model ?? "default"}
      choices={choices}
      disabled={disabled}
      onChange={(value) => onChange(value === "default" ? undefined : value)}
    />
  );
}

/**
 * The agent's name, runtime, models, capacity, instructions and workspace guide, saved together,
 * and deleting the agent.
 */
export function GeneralSettings({
  scope,
  agent,
  onDeleted,
}: {
  scope: QueryScope;
  agent: AgentConfig;
  onDeleted: () => void;
}) {
  const { save, remove } = useAgentMutations(scope);
  const saved = definitionOf(agent);
  const [values, setValues] = useState(saved);
  const [switching, setSwitching] = useState<HarnessKind>();
  const [deleting, setDeleting] = useState(false);
  const [errors, setErrors] = useState<Partial<Record<"name" | "maxConcurrentTurns", string>>>({});
  const busy = save.isPending || remove.isPending;
  const change = (changes: Partial<SaveAgentInput>) =>
    setValues((current) => ({ ...current, ...changes }));
  const dirty =
    values.name !== saved.name ||
    values.harness !== saved.harness ||
    (values.model ?? undefined) !== (saved.model ?? undefined) ||
    (values.memoryModel ?? undefined) !== (saved.memoryModel ?? undefined) ||
    values.instructions !== saved.instructions ||
    (values.maxConcurrentTurns ?? 3) !== (saved.maxConcurrentTurns ?? 3) ||
    (values.substrateGuide ?? true) !== (saved.substrateGuide ?? true);
  const submit = () => {
    // Run settings and apps save on their own pages, so the form keeps their saved values.
    const parsed = agentFields.safeParse({
      ...values,
      enabled: agent.enabled,
      disabledApps: agent.disabledApps,
    });
    if (!parsed.success) {
      const next: typeof errors = {};
      for (const issue of parsed.error.issues) {
        const field = issue.path[0];
        if ((field === "name" || field === "maxConcurrentTurns") && !next[field])
          next[field] = issue.message;
      }
      return setErrors(next);
    }
    setErrors({});
    save.mutate(parsed.data);
  };
  const current = harnessLabel(values.harness);
  const next = switching && harnessLabel(switching);
  return (
    <KeyboardAvoidingView className="flex-1">
      <ScrollView
        className="flex-1"
        contentContainerClassName="px-4 pb-16"
        {...keyboardDismissProps}
      >
        <Detail title="Name">
          <TextField
            label="Agent name"
            placeholder="For example: Release helper"
            maxLength={200}
            editable={!busy}
            value={values.name}
            error={errors.name}
            onChange={(name) => change({ name })}
          />
        </Detail>
        <Detail title="Runtime" description="The agent that does the work, on its home desktop.">
          <RuntimeChoice
            value={values.harness}
            disabled={busy}
            onValueChange={(harness) => harness !== values.harness && setSwitching(harness)}
          />
        </Detail>
        <Detail title="Model">
          <ModelField
            label="Model"
            harness={values.harness}
            model={values.model}
            disabled={busy}
            onChange={(model) => change({ model })}
          />
          <ModelDesktopNote harness={values.harness} />
        </Detail>
        <Detail
          title="Memory model"
          description="The model it uses to review and organize its memory."
        >
          <ModelField
            label="Memory model"
            memory
            harness={values.harness}
            model={values.memoryModel}
            disabled={busy}
            onChange={(memoryModel) => change({ memoryModel })}
          />
        </Detail>
        <Detail title="Capacity">
          <TextField
            label="Max concurrent turns"
            keyboardType="number-pad"
            maxLength={1}
            editable={!busy}
            value={String(values.maxConcurrentTurns ?? 3)}
            error={errors.maxConcurrentTurns}
            description="Run 1–3 turns at once across conversations and memory reviews. Each conversation runs one turn at a time. The desktop runs at most 3 turns in total. Lowering this limit lets current turns finish."
            onChange={(text) =>
              change({ maxConcurrentTurns: /^\d$/.test(text) ? Number(text) : Number.NaN })
            }
          />
        </Detail>
        <Detail title="Instructions">
          <TextField
            label="Additional instructions (optional)"
            multiline
            maxLength={100000}
            editable={!busy}
            value={values.instructions}
            onChange={(instructions) => change({ instructions })}
          />
        </Detail>
        <Detail title="Workspace guide">
          <SwitchField
            label="Substrate guide"
            description="Turn it off if the folder it works in has its own instructions."
            checked={values.substrateGuide ?? true}
            onChange={(substrateGuide) => change({ substrateGuide })}
          />
        </Detail>
        <View className="gap-3 py-6">
          <Text className="text-sm font-medium" accessibilityRole="header">
            Delete agent
          </Text>
          <Text className="text-sm text-muted-foreground">
            Its direct conversations are deleted. Messages in shared conversations stay. You can’t
            undo this.
          </Text>
          <Button
            variant="destructive"
            className="self-start"
            disabled={busy}
            onPress={() => setDeleting(true)}
          >
            <Text>Delete {agent.name}</Text>
          </Button>
        </View>
      </ScrollView>
      {dirty || save.isPending || save.error ? (
        <View className="gap-2 border-t border-border bg-surface px-4 py-3">
          <MutationError error={save.error} />
          <View className="flex-row justify-end gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onPress={() => {
                setValues(saved);
                setErrors({});
                save.reset();
              }}
            >
              <Text>Discard</Text>
            </Button>
            <PendingButton
              size="sm"
              pending={save.isPending}
              disabled={!dirty}
              label="Save"
              onPress={submit}
            />
          </View>
        </View>
      ) : null}
      {switching ? (
        <ConfirmSheet
          title={`Switch to ${next}?`}
          description={`Skills and MCP servers are set up for each runtime, so the ones it has on ${current} don’t move to ${next}. Its model and memory model go back to ${next}’s defaults. Nothing changes until you save.`}
          confirmLabel={`Switch to ${next}`}
          onCancel={() => setSwitching(undefined)}
          onConfirm={() => {
            change({ harness: switching, model: undefined, memoryModel: undefined });
            setSwitching(undefined);
          }}
        />
      ) : null}
      {deleting ? (
        <ConfirmSheet
          title={`Delete ${agent.name}?`}
          description="This deletes its direct conversations and all their messages in every workspace. Messages in shared conversations stay. This can’t be undone."
          confirmLabel={`Delete ${agent.name}`}
          destructive
          pending={remove.isPending}
          error={remove.error}
          onCancel={() => {
            setDeleting(false);
            remove.reset();
          }}
          onConfirm={() => {
            const feedback = captureToast();
            // The refetched catalog drops the agent and unmounts this view first.
            void remove
              .mutateAsync(agent.id)
              .then(() => {
                feedback.success("Agent deleted.");
                setDeleting(false);
                onDeleted();
              })
              .catch(() => {});
          }}
        />
      ) : null}
    </KeyboardAvoidingView>
  );
}
