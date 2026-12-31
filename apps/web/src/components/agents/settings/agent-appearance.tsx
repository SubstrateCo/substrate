import {
  AVAILABLE_BODIES,
  BODY_COLOR_NAMES,
  BODY_COLORS,
  decodeAvatarCode,
  EYE_COLOR_NAMES,
  EYE_COLORS,
  generateAvatarCode,
  readableEyeColors,
  withAvatarChoices,
  type AvatarBody,
  type AvatarChoices,
  type BodyColorName,
  type EyeColorName,
} from "@substrate/agent-avatars/config";
import type { AgentAvatarCode, AgentConfiguration } from "@substrate/contracts/agents";
import type { HexColor } from "@substrate/contracts/colors";

import type { ReactNode } from "react";

import { AgentAvatarView } from "@/components/agents/agent-avatar";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { SettingsCard } from "@/components/layout/settings";
import { Button } from "@/components/ui/button";
import { FieldLegend, FieldSet } from "@/components/ui/field";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useAgentAvatarMutation } from "@/queries/agents/mutations";
import { Shuffle } from "lucide-react";

function differentRandomAvatar(current: string) {
  let next: string;
  do next = generateAvatarCode(crypto.randomUUID());
  while (next === current);
  return next;
}

function ChoiceGrid<T extends string>(props: {
  legend: string;
  options: readonly T[];
  value: T | undefined;
  disabled: boolean;
  readable?: readonly T[];
  onChoose: (value: T) => void;
  renderOption: (value: T) => ReactNode;
}) {
  return (
    <FieldSet disabled={props.disabled}>
      <FieldLegend>{props.legend}</FieldLegend>
      <ToggleGroup
        type="single"
        variant="tile"
        value={props.value ?? ""}
        onValueChange={(next) => {
          const option = props.options.find((candidate) => candidate === next);
          if (option) props.onChoose(option);
        }}
      >
        {props.options.map((option) => {
          const hidden = props.readable && !props.readable.includes(option);
          const name = option.charAt(0).toUpperCase() + option.slice(1);
          const label = hidden ? `${name} (hard to see)` : name;
          return (
            <Tooltip key={option}>
              <TooltipTrigger asChild>
                <span className="inline-flex">
                  <ToggleGroupItem value={option} aria-label={label} disabled={hidden}>
                    {props.renderOption(option)}
                  </ToggleGroupItem>
                </span>
              </TooltipTrigger>
              <TooltipContent>{label}</TooltipContent>
            </Tooltip>
          );
        })}
      </ToggleGroup>
    </FieldSet>
  );
}

const swatch = (color: HexColor) => (
  <span
    aria-hidden="true"
    className="size-6 rounded-full bg-(--swatch) inset-ring inset-ring-foreground/15"
    style={{ "--swatch": color }}
  />
);

export function AgentAppearance({ agent }: { agent: AgentConfiguration }) {
  const { userId } = useWorkspaceScope();
  const save = useAgentAvatarMutation(userId);
  return (
    <AvatarPicker
      label="Agent appearance"
      name={agent.name}
      avatar={agent.avatar}
      error={save.variables?.id === agent.id ? save.error : null}
      onChange={(avatar) => save.mutate({ id: agent.id, avatar })}
    />
  );
}

/** Chooses an agent avatar: a preview, Randomize, then shape and colours. Saves each choice. */
export function AvatarPicker({
  label,
  name,
  avatar,
  error,
  onChange,
}: {
  label: string;
  name: string;
  avatar: AgentAvatarCode;
  error: Error | null;
  onChange: (avatar: AgentAvatarCode) => void;
}) {
  const look = decodeAvatarCode(avatar);
  const choose = (choice: AvatarChoices) => {
    const next = withAvatarChoices(avatar, choice);
    if (next && next !== avatar) onChange(next);
  };
  return (
    <SettingsCard label={label}>
      <div className="flex min-w-0 flex-col gap-6 @2xl/content:flex-row @2xl/content:items-start">
        <div className="relative flex h-40 w-full shrink-0 items-center justify-center rounded-lg bg-inset @2xl/content:h-64 @2xl/content:w-64">
          <AgentAvatarView
            avatar={avatar}
            size="2xl"
            ambient="lively"
            interactive
            label={`${name}'s avatar`}
          />
          <div className="absolute top-3 right-3 flex">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!look}
              onClick={() => onChange(differentRandomAvatar(avatar))}
            >
              <Shuffle aria-hidden="true" /> Randomize
            </Button>
          </div>
        </div>
        <div className="grid min-w-0 flex-1 gap-6">
          <ChoiceGrid<AvatarBody>
            legend="Shape"
            options={AVAILABLE_BODIES}
            value={look?.body}
            disabled={!look}
            onChoose={(body) => choose({ body })}
            renderOption={(body) => (
              <AgentAvatarView
                avatar={withAvatarChoices(avatar, { body }) ?? avatar}
                animated={false}
              />
            )}
          />
          <ChoiceGrid<BodyColorName>
            legend="Colour"
            options={BODY_COLOR_NAMES}
            value={BODY_COLOR_NAMES.find((color) => color === look?.color)}
            disabled={!look}
            onChoose={(color) => choose({ color })}
            renderOption={(color) => swatch(BODY_COLORS[color])}
          />
          <ChoiceGrid<EyeColorName>
            legend="Eye colour"
            options={EYE_COLOR_NAMES}
            value={EYE_COLOR_NAMES.find((eyeColor) => eyeColor === look?.eyeColor)}
            disabled={!look}
            onChoose={(eyeColor) => choose({ eyeColor })}
            readable={readableEyeColors(avatar)}
            renderOption={(eyeColor) => swatch(EYE_COLORS[eyeColor])}
          />
          <FormMessage error={error} errorDescription="We couldn't save that change. Try again." />
        </div>
      </div>
    </SettingsCard>
  );
}
