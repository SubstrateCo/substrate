import type { HarnessKind } from "@substrate/contracts/harness-runtime";

import { revalidateLogic, useForm } from "@tanstack/react-form";
import { useQuery } from "@tanstack/react-query";

import { useId, useState, type ComponentProps } from "react";

import { StepList } from "./step-list";
import { DesktopPicker } from "@/components/agents/device/desktop-picker";
import { InstructionsField } from "@/components/agents/editors/instructions-field";
import { HarnessIcon } from "@/components/agents/model-picker/harness-icon";
import { defaultModelLabel, ModelList } from "@/components/agents/model-picker/model-list";
import { HarnessSetup } from "@/components/agents/runtime/harness-setup";
import { RuntimeChoice } from "@/components/agents/runtime/runtime-choice";
import { useHarnessReadiness } from "@/components/agents/runtime/use-harness-readiness";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { keepFocusOnPointerDown } from "@/components/feedback/dialogs/keep-focus";
import { FormTextField } from "@/components/forms/form-text-field";
import { SettingsNote } from "@/components/layout/settings-section";
import { Button } from "@/components/ui/button";
import { FieldDescription, FieldSet } from "@/components/ui/field";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { agentFields } from "@/lib/agents/agent-fields";
import { harnessLabel } from "@/lib/agents/harness/harness-meta";
import { canUseHarness, defaultHarness } from "@/lib/agents/harness/harness-readiness";
import { withSavedModel } from "@/lib/agents/harness/model-choices";
import { harnessBridge } from "@/lib/desktop/bridges";
import { agentDevicesOptions } from "@/queries/agents/catalog";
import { harnessModelsQueryOptions } from "@/queries/agents/harness/models";
import { useAgentMutations } from "@/queries/agents/mutations";
import { ArrowLeft, Laptop } from "lucide-react";

const steps = [
  {
    label: "Runtime",
    next: "Next: Model",
    description:
      "Choose the runtime that does the work. It runs on your desktop with your account.",
  },
  {
    label: "Model",
    next: "Next: Details",
    description: "Choose the model it thinks with. You can change it later.",
  },
  {
    label: "Details",
    next: "Create agent",
    description: "Name it and say what it should help with. You can change everything later.",
  },
] as const;

const detailFields = agentFields.pick({ name: true, instructions: true });

/**
 * Creates an agent in three steps: the harness, then one of its models, then the details. Its
 * frame, a dialog or a page, renders a `<form {...formProps}>` and lays out the other parts inside
 * it. `pending` stays on until `onCreated` settles.
 */
export function useNewAgentWizard(onCreated: (id: string) => void | Promise<void>) {
  const { userId, organizationId } = useWorkspaceScope();
  const { save } = useAgentMutations(userId);
  const formId = useId();
  const devices = useQuery(agentDevicesOptions(userId));
  const [deviceId, setDeviceId] = useState<string>();
  const target = devices.data?.find((device) =>
    deviceId ? device.id === deviceId : device.current,
  );
  const desktop = !!harnessBridge() && !!target?.current;
  const canAssign = devices.isSuccess && (!!target || (!deviceId && devices.data.length === 0));
  const { readiness } = useHarnessReadiness(undefined, desktop);
  const [step, setStep] = useState(0);
  const [picked, setPicked] = useState<HarnessKind>();
  const [model, setModel] = useState<string>();
  const [finishing, setFinishing] = useState(false);
  const harness = picked ?? defaultHarness(readiness);
  const pending = save.isPending || finishing;
  const form = useForm({
    defaultValues: { name: "", instructions: "" },
    validationLogic: revalidateLogic({ mode: "submit", modeAfterSubmission: "change" }),
    validators: { onDynamic: detailFields },
    onSubmit: ({ value }) => {
      if (pending || !harness || !canAssign) return;
      save.mutate(
        agentFields.parse({
          ...value,
          homeDeviceId: target?.id,
          harness,
          model,
          enabled: true,
          maxConcurrentTurns: 3,
          disabledApps: [],
          substrateGuide: true,
        }),
        {
          onSuccess: (saved) => {
            setFinishing(true);
            void Promise.resolve(onCreated(saved.id)).finally(() => setFinishing(false));
          },
        },
      );
    },
  });
  const ready = canAssign && !!harness && canUseHarness(readiness[harness]);
  const current = steps[step]!;
  const label = harness ? harnessLabel(harness) : "";
  const catalog = useQuery({
    ...harnessModelsQueryOptions(userId, organizationId, harness ?? "opencode"),
    enabled: desktop && !!harness,
  });
  const modelName =
    withSavedModel((desktop && catalog.data?.models) || [], model).saved?.name ?? defaultModelLabel;
  function chooseHarness(next: HarnessKind) {
    // A model belongs to its harness.
    if (next !== harness) setModel(undefined);
    setPicked(next);
  }
  function advance() {
    if (!canAssign || (step === 0 && !ready)) return;
    if (step === 0) setDeviceId(target?.id);
    if (step < steps.length - 1) return setStep(step + 1);
    void form.handleSubmit();
  }
  const fields = (
    <>
      <div className="contents max-md:group-has-[textarea:focus]/dialog-prompt:grid max-md:group-has-[textarea:focus]/dialog-prompt:min-h-0 max-md:group-has-[textarea:focus]/dialog-prompt:flex-1 max-md:group-has-[textarea:focus]/dialog-prompt:grid-rows-1">
        <FieldSet disabled={pending}>
          {(step === 0 || !canAssign) && (
            <DesktopPicker
              devices={devices}
              value={target?.id}
              onChange={(id) => {
                setDeviceId(id);
                setModel(undefined);
                setStep(0);
              }}
            />
          )}
          {step === 0 && (
            <>
              <RuntimeChoice value={harness} readiness={readiness} onValueChange={chooseHarness} />
              {harness &&
                (desktop ? (
                  <HarnessSetup key={harness} harness={harness} />
                ) : (
                  <SettingsNote icon={<Laptop />}>
                    Make sure {label} is installed and signed in on{" "}
                    {target?.name ?? "your home desktop"}. This device can’t check its setup.
                  </SettingsNote>
                ))}
            </>
          )}
          {step === 1 && harness && (
            <div className="grid min-w-0 gap-2">
              <ModelList
                local={desktop}
                inline
                label={`${label} models`}
                harness={harness}
                model={model}
                onSelect={setModel}
              />
              <FieldDescription>
                Leave the default if you’re not sure. Its memory model and other options are in its
                settings.
              </FieldDescription>
            </div>
          )}
          {step === 2 && harness && (
            <>
              <p className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground max-md:group-has-[textarea:focus]/dialog-prompt:hidden">
                <HarnessIcon harness={harness} compact />
                <span className="truncate">
                  {label} · {modelName} · {target?.name ?? "No desktop assigned"}
                </span>
              </p>
              <form.Field name="name">
                {(field) => (
                  <div className="max-md:group-has-[textarea:focus]/dialog-prompt:hidden">
                    <FormTextField
                      field={field}
                      id={`${formId}-name`}
                      label="Agent name"
                      required
                      autoFocus
                      maxLength={200}
                      placeholder="For example: Release helper"
                    />
                  </div>
                )}
              </form.Field>
              <form.Subscribe selector={(state) => state.values.name}>
                {(name) => (
                  <form.Field name="instructions">
                    {(field) => (
                      <InstructionsField
                        field={field}
                        label="What should it help with? (optional)"
                        harness={harness}
                        name={name}
                        rules
                        compact
                      />
                    )}
                  </form.Field>
                )}
              </form.Subscribe>
            </>
          )}
        </FieldSet>
      </div>
      <FormMessage
        error={save.error}
        errorDescription="We couldn’t create this agent. Try again."
      />
    </>
  );
  return {
    formProps: {
      id: formId,
      noValidate: true,
      onSubmit: (event) => {
        event.preventDefault();
        if (!pending) advance();
      },
    } satisfies ComponentProps<"form">,
    description: current.description,
    stepList: <StepList steps={steps.map((item) => item.label)} current={step} />,
    fields,
    back: step > 0 && (
      <Button
        type="button"
        variant="ghost"
        disabled={pending}
        onPointerDown={keepFocusOnPointerDown}
        onClick={() => setStep(step - 1)}
      >
        <ArrowLeft />
        Back
      </Button>
    ),
    submit: (
      <PendingButton
        type="submit"
        pending={pending}
        onPointerDown={keepFocusOnPointerDown}
        disabled={!canAssign || (step === 0 && !ready)}
      >
        {current.next}
      </PendingButton>
    ),
    pending,
  };
}
