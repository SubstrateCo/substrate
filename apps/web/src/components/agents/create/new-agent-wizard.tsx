import { revalidateLogic, useForm } from "@tanstack/react-form";
import { useQuery } from "@tanstack/react-query";

import { useId, useState, type ComponentProps } from "react";

import { DesktopPicker } from "@/components/agents/device/desktop-picker";
import { InstructionsField } from "@/components/agents/editors/instructions-field";
import { HarnessIcon } from "@/components/agents/model-picker/harness-icon";
import { defaultModelLabel, ModelList } from "@/components/agents/model-picker/model-list";
import { RuntimeModelFields } from "@/components/agents/runtime/runtime-choice";
import { useRuntimeSelection } from "@/components/agents/runtime/use-harness-readiness";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { keepFocusOnPointerDown } from "@/components/feedback/dialogs/keep-focus";
import { FormTextField } from "@/components/forms/form-text-field";
import { Button } from "@/components/ui/button";
import { FieldDescription, FieldSet } from "@/components/ui/field";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { agentFields } from "@/lib/agents/agent-fields";
import { harnessLabel } from "@/lib/agents/harness/harness-meta";
import { canUseHarness } from "@/lib/agents/harness/harness-readiness";
import { withSavedModel } from "@/lib/agents/harness/model-choices";
import { harnessBridge } from "@/lib/desktop/bridges";
import { agentDevicesOptions } from "@/queries/agents/catalog";
import { useAgentMutations } from "@/queries/agents/mutations";
import { cn } from "cn";
import { ArrowLeft, Check } from "lucide-react";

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
  const { userId } = useWorkspaceScope();
  const { save } = useAgentMutations(userId);
  const formId = useId();
  const devices = useQuery(agentDevicesOptions(userId));
  const [deviceId, setDeviceId] = useState<string>();
  const target = devices.data?.find((device) =>
    deviceId ? device.id === deviceId : device.current,
  );
  const desktop = !!harnessBridge() && !!target?.current;
  const canAssign = devices.isSuccess && (!!target || (!deviceId && devices.data.length === 0));
  const { readiness, harness, model, models, setModel, selectHarness } = useRuntimeSelection({
    local: desktop,
  });
  const [step, setStep] = useState(0);
  const [finishing, setFinishing] = useState(false);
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
  const modelName = withSavedModel(models, model).saved?.name ?? defaultModelLabel;

  const advance = () => {
    if (!canAssign || (step === 0 && !ready)) return;
    if (step === 0) setDeviceId(target?.id);
    if (step < steps.length - 1) return setStep(step + 1);
    void form.handleSubmit();
  };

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
    stepList: (
      <ol aria-label="Steps" className="flex w-full min-w-0 items-center gap-2 text-sm">
        {steps.map(({ label: stepLabel }, index) => {
          const done = index < step;
          const active = index === step;
          const last = index === steps.length - 1;
          return (
            <li
              key={stepLabel}
              aria-current={active ? "step" : undefined}
              className={cn("flex min-w-0 items-center gap-2", !last && "flex-1")}
            >
              <span
                aria-hidden="true"
                className={cn(
                  "grid size-5 shrink-0 place-items-center rounded-full border text-xs tabular-nums",
                  done && "border-primary bg-primary text-primary-foreground",
                  active && "border-primary text-primary",
                  !done && !active && "text-muted-foreground",
                )}
              >
                {done ? <Check className="size-3" /> : index + 1}
              </span>
              <span
                className={cn(
                  "min-w-0 break-words",
                  active ? "font-medium" : "text-muted-foreground",
                )}
              >
                {stepLabel}
                {done && <span className="sr-only"> (done)</span>}
              </span>
              {!last && (
                <span
                  aria-hidden="true"
                  className={cn("h-px min-w-4 flex-1", done ? "bg-primary" : "bg-border")}
                />
              )}
            </li>
          );
        })}
      </ol>
    ),
    fields: (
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
              <RuntimeModelFields
                harness={harness}
                readiness={readiness}
                local={desktop}
                deviceName={target?.name}
                onHarnessChange={selectHarness}
              />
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
                  Leave the default if you’re not sure. Its memory model and other options are in
                  its settings.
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
    ),
    back: step > 0 && (
      <Button
        type="button"
        variant="ghost"
        disabled={pending}
        onPointerDown={keepFocusOnPointerDown}
        onClick={() => setStep(step - 1)}
      >
        <ArrowLeft /> Back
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
