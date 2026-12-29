import type { HarnessKind } from "@substrate/contracts/harness-runtime";

import { useId, useState } from "react";

import { useHarnessReadiness } from "./use-harness-readiness";
import { HarnessUpdater } from "@/components/agents/install/harness-updater";
import { HarnessAvailability } from "@/components/agents/model-picker/harness-availability";
import { HarnessIcon } from "@/components/agents/model-picker/harness-icon";
import { ModelList } from "@/components/agents/model-picker/model-list";
import { HarnessAccount } from "@/components/agents/sign-in/harness-account";
import { Tag, type TagTone } from "@/components/feedback/badges/tag";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { SettingsNote } from "@/components/layout/settings";
import { Field, FieldContent, FieldDescription, FieldLabel } from "@/components/ui/field";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { harnessLabel, harnessOptions } from "@/lib/agents/harness/harness-meta";
import type { HarnessReadiness } from "@/lib/agents/harness/harness-readiness";
import { Check, Laptop } from "lucide-react";

const readinessTags: Record<
  Exclude<HarnessReadiness, "desktop-required">,
  { tone: TagTone; label: string }
> = {
  checking: { tone: "default", label: "Checking" },
  ready: { tone: "success", label: "Ready" },
  "sign-in": { tone: "warning", label: "Sign in" },
  install: { tone: "default", label: "Not installed" },
  "update-required": { tone: "warning", label: "Update needed" },
  missing: { tone: "destructive", label: "Can’t run" },
  error: { tone: "destructive", label: "Couldn’t check" },
};

function ReadinessTag({ readiness }: { readiness: HarnessReadiness }) {
  if (readiness === "desktop-required") return null;
  const { tone, label } = readinessTags[readiness];
  let icon;
  if (readiness === "checking") icon = <Spinner aria-hidden="true" />;
  else if (readiness === "ready") icon = <Check aria-hidden="true" className="size-3" />;
  return (
    <Tag tone={tone} icon={icon} className="shrink-0">
      {label}
    </Tag>
  );
}

/** Confirm the harness change before resetting the model choices. */
export function RuntimeField(props: {
  local: boolean;
  agentId: string;
  value: HarnessKind;
  disabled: boolean;
  onChange: (value: HarnessKind) => void;
}) {
  const { readiness } = useHarnessReadiness(props.agentId, props.local);
  const [switching, setSwitching] = useState<HarnessKind>();
  const current = harnessLabel(props.value);
  const next = switching && harnessLabel(switching);
  return (
    <div className="grid min-w-0 gap-3">
      <Select
        value={props.value}
        disabled={props.disabled}
        onValueChange={(value) => {
          const option = harnessOptions.find((item) => item.value === value);
          if (option && option.value !== props.value) setSwitching(option.value);
        }}
      >
        <SelectTrigger width="fill" aria-label="Harness">
          <SelectValue>
            <HarnessIcon harness={props.value} compact />
            {current}
            <ReadinessTag readiness={readiness[props.value]} />
          </SelectValue>
        </SelectTrigger>
        <SelectContent position="popper" width="trigger" wrap>
          {harnessOptions.map((option) => (
            <SelectItem key={option.value} value={option.value} textValue={option.label}>
              <HarnessIcon harness={option.value} />
              <span className="grid gap-1 py-1">
                <span className="flex flex-wrap items-center gap-2 font-medium">
                  {option.label}
                  <ReadinessTag readiness={readiness[option.value]} />
                </span>
                <span className="text-xs text-muted-foreground">{option.description}</span>
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {props.local && (
        <HarnessSetup key={props.value} harness={props.value} agentId={props.agentId} />
      )}
      {switching && (
        <ConfirmDialog
          title={`Switch to ${next}?`}
          description={`Substrate will copy this agent’s local skills from ${current} to ${next} without replacing existing files. The model and memory model will reset to ${next}’s defaults.`}
          confirmLabel={`Switch to ${next}`}
          onConfirm={() => {
            props.onChange(switching);
            setSwitching(undefined);
          }}
          onClose={() => setSwitching(undefined)}
        />
      )}
    </div>
  );
}

/** One card per harness, with what it is and whether it can run on this desktop. */
export function RuntimeChoice(props: {
  value: HarnessKind | undefined;
  readiness: Record<HarnessKind, HarnessReadiness>;
  disabled?: boolean;
  onValueChange: (harness: HarnessKind) => void;
}) {
  const id = useId();
  return (
    <RadioGroup
      aria-label="Runtime"
      value={props.value ?? ""}
      disabled={props.disabled}
      onValueChange={(next) => {
        const option = harnessOptions.find((candidate) => candidate.value === next);
        if (option) props.onValueChange(option.value);
      }}
    >
      {harnessOptions.map((option) => (
        <FieldLabel key={option.value} htmlFor={`${id}-${option.value}`}>
          <Field orientation="horizontal">
            <HarnessIcon harness={option.value} />
            <FieldContent>
              <span className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{option.label}</span>
                <ReadinessTag readiness={props.readiness[option.value]} />
              </span>
              <FieldDescription>{option.description}</FieldDescription>
            </FieldContent>
            <RadioGroupItem id={`${id}-${option.value}`} value={option.value} />
          </Field>
        </FieldLabel>
      ))}
    </RadioGroup>
  );
}

/** The chosen harness on this desktop: its version, update controls, and connected account. */
export function HarnessSetup({ harness, agentId }: { harness: HarnessKind; agentId?: string }) {
  return (
    <HarnessUpdater>
      {(update) => (
        <div className="grid min-w-0 gap-3">
          <HarnessAccount agentId={agentId} harness={harness}>
            <HarnessAvailability harness={harness} onUpdate={update} compact={!!agentId} />
          </HarnessAccount>
        </div>
      )}
    </HarnessUpdater>
  );
}

/** Runtime picker paired with local harness setup (or remote reminder) and optional model list. */
export function RuntimeModelFields(props: {
  harness: HarnessKind | undefined;
  readiness: Record<HarnessKind, HarnessReadiness>;
  model?: string;
  local?: boolean;
  deviceName?: string;
  onHarnessChange: (harness: HarnessKind) => void;
  onModelChange?: (model: string | undefined) => void;
}) {
  const local = props.local ?? true;
  return (
    <>
      <RuntimeChoice
        value={props.harness}
        readiness={props.readiness}
        onValueChange={props.onHarnessChange}
      />
      {props.harness &&
        (local ? (
          <HarnessSetup key={props.harness} harness={props.harness} />
        ) : (
          <SettingsNote icon={<Laptop />}>
            Make sure {harnessLabel(props.harness)} is installed and signed in on{" "}
            {props.deviceName ?? "your home desktop"}. This device can’t check its setup.
          </SettingsNote>
        ))}
      {props.harness && props.onModelChange && (
        <ModelList
          inline
          local={local}
          harness={props.harness}
          model={props.model}
          onSelect={props.onModelChange}
        />
      )}
    </>
  );
}
