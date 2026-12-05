import {
  BODIES,
  BODY_COLOR_NAMES,
  BODY_COLORS,
  decodeAvatarCode,
  EYE_COLOR_NAMES,
  EYE_COLORS,
  EYE_STYLES,
  FILLS,
  randomAvatarCode,
  readableEyeColors,
  withAvatarChoices,
  type AvatarBody,
  type AvatarChoices,
  type AvatarFill,
  type BodyColorName,
  type EyeColorName,
  type EyeStyle,
} from "@substrate/agent-avatars/config";
import type { AgentConfiguration } from "@substrate/contracts/agents";

import type { ReactNode } from "react";

import { AgentAvatarView } from "@/components/agents/agent-avatar";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { SettingsCard } from "@/components/layout/settings-section";
import { Button } from "@/components/ui/button";
import { FieldLegend, FieldSet } from "@/components/ui/field";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useAgentAvatarMutation } from "@/queries/agents/mutations";
import { Shuffle } from "lucide-react";

/** A random look that differs from the current one. */
function differentRandomAvatar(current: string) {
  let next = randomAvatarCode(crypto.randomUUID());
  while (next === current) next = randomAvatarCode(crypto.randomUUID());
  return next;
}

const bodyLabels: Record<AvatarBody, string> = {
  circle: "Circle",
  squircle: "Squircle",
  pill: "Pill",
  blob: "Blob",
  drop: "Drop",
  hexagon: "Hexagon",
  prism: "Prism",
  lumen: "Lumen",
};

const colorLabels: Record<BodyColorName, string> = {
  slate: "Slate",
  ink: "Ink",
  ocean: "Ocean",
  teal: "Teal",
  moss: "Moss",
  lemon: "Lemon",
  sunset: "Sunset",
  rose: "Rose",
  plum: "Plum",
  clay: "Clay",
  cloud: "Cloud",
};

const fillLabels: Record<AvatarFill, string> = { gradient: "Gradient", solid: "Solid" };

const eyeLabels: Record<EyeStyle, string> = {
  round: "Round",
  tall: "Tall",
  wide: "Wide",
  dot: "Dot",
  square: "Square",
  curious: "Curious",
};

const eyeColorLabels: Record<EyeColorName, string> = {
  white: "White",
  cream: "Cream",
  mint: "Mint",
  sky: "Sky",
  amber: "Amber",
  ink: "Ink",
};

function ChoiceTile({
  value,
  label,
  disabled,
  children,
}: {
  value: string;
  label: string;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      {/* The trigger wraps the item, so the tooltip does not replace its selected state. */}
      <TooltipTrigger asChild>
        <span className="inline-flex">
          <ToggleGroupItem value={value} aria-label={label} disabled={disabled}>
            {children}
          </ToggleGroupItem>
        </span>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

function ChoiceGrid<T extends string>({
  legend,
  options,
  value,
  disabled,
  onChoose,
  renderOption,
}: {
  legend: string;
  options: readonly T[];
  value: T | undefined;
  disabled: boolean;
  onChoose: (value: T) => void;
  renderOption: (value: T) => ReactNode;
}) {
  return (
    <FieldSet disabled={disabled}>
      <FieldLegend variant="label">{legend}</FieldLegend>
      <ToggleGroup
        type="single"
        variant="tile"
        size="tile"
        spacing={2}
        // A wide page shows each choice in one row; a phone wraps them into a grid.
        className="grid grid-cols-6 @2xl/content:flex @2xl/content:flex-wrap"
        value={value ?? ""}
        onValueChange={(next) => {
          // A single toggle group clears its value when the chosen tile is pressed again.
          const option = options.find((candidate) => candidate === next);
          if (option) onChoose(option);
        }}
      >
        {options.map(renderOption)}
      </ToggleGroup>
    </FieldSet>
  );
}

function Swatch({ color }: { color: string }) {
  return (
    <span
      aria-hidden="true"
      className="size-6 rounded-full bg-(--swatch) inset-ring inset-ring-foreground/15"
      style={{ "--swatch": color }}
    />
  );
}

export function AgentAppearance({ agent }: { agent: AgentConfiguration }) {
  const { userId } = useWorkspaceScope();
  const save = useAgentAvatarMutation(userId);
  const { name, avatar } = agent;
  const look = decodeAvatarCode(avatar);
  const readable = readableEyeColors(avatar);
  const choose = (choice: AvatarChoices) => {
    const next = withAvatarChoices(avatar, choice);
    if (next && next !== avatar) save.mutate({ id: agent.id, avatar: next });
  };
  const preview = (choice: AvatarChoices) => (
    <AgentAvatarView avatar={withAvatarChoices(avatar, choice) ?? avatar} animated={false} />
  );
  // A wide page puts the preview beside the choices, so each choice fits on one row.
  return (
    <SettingsCard label="Agent appearance">
      <div className="flex min-w-0 flex-col gap-6 @2xl/content:flex-row @2xl/content:items-start">
        <div className="relative flex h-40 w-full shrink-0 items-center justify-center rounded-lg bg-inset @2xl/content:h-64 @2xl/content:w-64">
          <AgentAvatarView
            avatar={avatar}
            size="2xl"
            ambient="lively"
            interactive
            label={`${name}'s avatar`}
          />
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="absolute top-3 right-3"
            disabled={!look}
            onClick={() =>
              save.mutate({ id: agent.id, avatar: differentRandomAvatar(agent.avatar) })
            }
          >
            <Shuffle aria-hidden="true" />
            Randomize
          </Button>
        </div>
        <div className="grid min-w-0 flex-1 gap-6">
          <ChoiceGrid<AvatarBody>
            legend="Shape"
            options={BODIES}
            value={look?.body}
            disabled={!look}
            onChoose={(body) => choose({ body })}
            renderOption={(body) => (
              <ChoiceTile key={body} value={body} label={bodyLabels[body]}>
                {preview({ body })}
              </ChoiceTile>
            )}
          />
          <ChoiceGrid<BodyColorName>
            legend="Colour"
            options={BODY_COLOR_NAMES}
            value={BODY_COLOR_NAMES.find((color) => color === look?.color)}
            disabled={!look}
            onChoose={(color) => choose({ color })}
            renderOption={(color) => (
              <ChoiceTile key={color} value={color} label={colorLabels[color]}>
                <Swatch color={BODY_COLORS[color].solid} />
              </ChoiceTile>
            )}
          />
          <ChoiceGrid<AvatarFill>
            legend="Finish"
            options={FILLS}
            value={look?.fill}
            disabled={!look}
            onChoose={(fill) => choose({ fill })}
            renderOption={(fill) => (
              <ChoiceTile key={fill} value={fill} label={fillLabels[fill]}>
                {preview({ fill })}
              </ChoiceTile>
            )}
          />
          <ChoiceGrid<EyeStyle>
            legend="Eyes"
            options={EYE_STYLES}
            value={look?.eyes}
            disabled={!look}
            onChoose={(eyes) => choose({ eyes })}
            renderOption={(eyes) => (
              <ChoiceTile key={eyes} value={eyes} label={eyeLabels[eyes]}>
                {preview({ eyes })}
              </ChoiceTile>
            )}
          />
          <ChoiceGrid<EyeColorName>
            legend="Eye colour"
            options={EYE_COLOR_NAMES}
            value={EYE_COLOR_NAMES.find((eyeColor) => eyeColor === look?.eyeColor)}
            disabled={!look}
            onChoose={(eyeColor) => choose({ eyeColor })}
            renderOption={(eyeColor) => {
              const hidden = !readable.includes(eyeColor);
              return (
                <ChoiceTile
                  key={eyeColor}
                  value={eyeColor}
                  // The eyes would be hard to see on this body colour.
                  label={
                    hidden ? `${eyeColorLabels[eyeColor]} (hard to see)` : eyeColorLabels[eyeColor]
                  }
                  disabled={hidden}
                >
                  <Swatch color={EYE_COLORS[eyeColor]} />
                </ChoiceTile>
              );
            }}
          />
          <FormMessage
            error={save.variables?.id === agent.id ? save.error : null}
            errorDescription="We couldn't save that change. Try again."
          />
        </div>
      </div>
    </SettingsCard>
  );
}
