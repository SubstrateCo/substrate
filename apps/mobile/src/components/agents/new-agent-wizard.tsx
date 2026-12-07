import { agentFields } from "@substrate/contracts/agents/presentation/agent-fields";
import {
  harnessLabel,
  harnessOptions,
} from "@substrate/contracts/agents/presentation/harness-meta";
import {
  canUseHarness,
  defaultHarness,
  type HarnessReadiness,
} from "@substrate/contracts/agents/presentation/harness-readiness";
import {
  defaultModelLabel,
  newAgentSteps,
} from "@substrate/contracts/agents/presentation/new-agent-steps";
import type { HarnessKind } from "@substrate/contracts/harness-runtime";

import { Fragment, useState } from "react";
import { ScrollView, View } from "react-native";

import { HarnessDesktopNote, ModelDesktopNote, RuntimeChoice } from "./runtime-choice";
import { PendingButton } from "@/components/agent-work/pending-button";
import { KeyboardAvoidingView, keyboardDismissProps } from "@/components/messaging/shared/keyboard";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { useAgentMutations } from "@/features/agents/mutations";
import { TextField } from "@/features/records/ui/fields";
import { MutationError } from "@/features/records/ui/states";
import { captureToast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import type { QueryScope } from "@/queries/keys";
import { ArrowLeft, Check, CircleDot } from "lucide-react-native";

const steps = newAgentSteps;

/** A phone cannot check harnesses: each one waits for the desktop, which still lets setup go on. */
// SAFETY: the entries come from harnessOptions, which lists every harness once.
const phoneReadiness = Object.fromEntries(
  harnessOptions.map((option) => [option.value, "desktop-required"]),
) as Record<HarnessKind, HarnessReadiness>;

const detailFields = agentFields.pick({ name: true, instructions: true });

function StepList({ current }: { current: number }) {
  return (
    <View accessibilityLabel="Steps" className="flex-row items-center gap-2">
      {steps.map((step, index) => {
        const done = index < current;
        const active = index === current;
        const last = index === steps.length - 1;
        return (
          <Fragment key={step.label}>
            <View
              accessibilityLabel={`${step.label}${done ? " (done)" : ""}`}
              accessibilityState={{ selected: active }}
              className="flex-row items-center gap-2"
            >
              <View
                className={cn(
                  "size-5 items-center justify-center rounded-full border",
                  done && "border-primary bg-primary",
                  active && "border-primary",
                  !done && !active && "border-border",
                )}
              >
                {done ? (
                  <Icon as={Check} className="size-3 text-primary-foreground" />
                ) : (
                  <Text
                    className={cn("text-xs", active ? "text-primary" : "text-muted-foreground")}
                  >
                    {index + 1}
                  </Text>
                )}
              </View>
              <Text className={cn("text-sm", active ? "font-medium" : "text-muted-foreground")}>
                {step.label}
              </Text>
            </View>
            {!last ? (
              <View className={cn("h-px min-w-4 flex-1", done ? "bg-primary" : "bg-border")} />
            ) : null}
          </Fragment>
        );
      })}
    </View>
  );
}

/**
 * Creates an agent in three steps: the harness, then its model, then the details. Away from the
 * desktop the harness cannot be checked or its models listed, so the agent starts on the default
 * model, and the desktop finishes its setup.
 */
export function NewAgentWizard({
  scope,
  onCreated,
}: {
  scope: QueryScope;
  onCreated: (agentId: string) => void;
}) {
  const { save } = useAgentMutations(scope);
  const [step, setStep] = useState(0);
  const [picked, setPicked] = useState<HarnessKind>();
  const [name, setName] = useState("");
  const [instructions, setInstructions] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const harness = picked ?? defaultHarness(phoneReadiness);
  const ready = !!harness && canUseHarness(phoneReadiness[harness]);
  const current = steps[step]!;
  const label = harness ? harnessLabel(harness) : "";
  const pending = save.isPending;
  const details = detailFields.safeParse({ name, instructions });
  const nameError =
    submitted && !details.success
      ? details.error.issues.find((issue) => issue.path[0] === "name")?.message
      : undefined;
  const advance = () => {
    if (pending || (step === 0 && !ready)) return;
    if (step < steps.length - 1) return setStep(step + 1);
    setSubmitted(true);
    if (!details.success || !harness) return;
    const feedback = captureToast();
    save.mutate(
      agentFields.parse({
        ...details.data,
        harness,
        enabled: true,
        maxConcurrentTurns: 3,
        disabledApps: [],
        substrateGuide: true,
      }),
      {
        onSuccess: (saved) => {
          feedback.success("Agent created.");
          onCreated(saved.id);
        },
      },
    );
  };
  return (
    <KeyboardAvoidingView className="flex-1">
      <ScrollView
        className="flex-1"
        contentContainerClassName="gap-5 p-4 pb-12"
        {...keyboardDismissProps}
      >
        <StepList current={step} />
        <Text className="text-sm text-muted-foreground">{current.description}</Text>
        {step === 0 ? (
          <View className="gap-3">
            <RuntimeChoice value={harness} disabled={pending} onValueChange={setPicked} />
            {harness ? <HarnessDesktopNote harness={harness} /> : null}
          </View>
        ) : null}
        {step === 1 && harness ? (
          <View className="gap-2">
            <View
              accessibilityLabel={`${label} models`}
              className="overflow-hidden rounded-lg border border-border"
            >
              <View
                role="radio"
                accessibilityState={{ checked: true }}
                className="flex-row items-center gap-3 px-3 py-3"
              >
                <Icon as={CircleDot} className="size-4 text-primary" />
                <View className="min-w-0 flex-1">
                  <Text className="text-sm">{defaultModelLabel}</Text>
                  <Text className="text-xs text-muted-foreground">
                    {label} picks its own default
                  </Text>
                </View>
              </View>
            </View>
            <ModelDesktopNote harness={harness} />
            <Text className="text-xs text-muted-foreground">
              Leave the default if you’re not sure. Its memory model and other options are in its
              settings.
            </Text>
          </View>
        ) : null}
        {step === 2 && harness ? (
          <View className="gap-4">
            <Text className="text-sm text-muted-foreground">
              {label} · {defaultModelLabel}
            </Text>
            <TextField
              label="Agent name"
              autoFocus
              maxLength={200}
              placeholder="For example: Release helper"
              editable={!pending}
              value={name}
              error={nameError}
              returnKeyType="next"
              onChange={setName}
            />
            <TextField
              label="What should it help with? (optional)"
              multiline
              maxLength={100000}
              editable={!pending}
              value={instructions}
              onChange={setInstructions}
            />
          </View>
        ) : null}
        <MutationError error={save.error} />
      </ScrollView>
      <View className="flex-row items-center justify-between gap-2 border-t border-border bg-surface px-4 py-3">
        <View>
          {step > 0 ? (
            <Button variant="ghost" disabled={pending} onPress={() => setStep(step - 1)}>
              <Icon as={ArrowLeft} className="size-4 text-foreground" />
              <Text>Back</Text>
            </Button>
          ) : null}
        </View>
        <PendingButton
          pending={pending}
          disabled={step === 0 && !ready}
          label={current.next}
          onPress={advance}
        />
      </View>
    </KeyboardAvoidingView>
  );
}
