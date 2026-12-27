import type { HarnessKind } from "@substrate/contracts/harness-runtime";

import { useId } from "react";

import { HarnessUpdater } from "@/components/agents/install/harness-updater";
import { HarnessAvailability } from "@/components/agents/model-picker/harness-availability";
import { HarnessIcon } from "@/components/agents/model-picker/harness-icon";
import { ModelList } from "@/components/agents/model-picker/model-list";
import { HarnessAccount } from "@/components/agents/sign-in/harness-account";
import { Tag, type TagTone } from "@/components/feedback/badges/tag";
import { SettingsNote } from "@/components/layout/settings";
import { Field, FieldContent, FieldDescription, FieldLabel } from "@/components/ui/field";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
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
    <HarnessUpdater agentId={agentId}>
      {(update) => (
        <div className="grid min-w-0 gap-3">
          <HarnessAccount agentId={agentId} harness={harness}>
            {() => <HarnessAvailability harness={harness} agentId={agentId} onUpdate={update} />}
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
