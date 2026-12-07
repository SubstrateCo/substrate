import {
  harnessLabel,
  harnessOptions,
} from "@substrate/contracts/agents/presentation/harness-meta";
import type { HarnessKind } from "@substrate/contracts/harness-runtime";

import { View } from "react-native";

import { haptic } from "@/components/ui/haptics";
import { Icon } from "@/components/ui/icon";
import { Pressable } from "@/components/ui/pressable";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { Circle, CircleDot, Laptop } from "lucide-react-native";

/**
 * One row per harness, with what it is. A phone cannot check whether a harness runs on the
 * desktop, so it shows no readiness, as the web does away from the desktop.
 */
export function RuntimeChoice({
  value,
  disabled,
  onValueChange,
}: {
  value: HarnessKind | undefined;
  disabled?: boolean;
  onValueChange: (harness: HarnessKind) => void;
}) {
  return (
    <View role="radiogroup" accessibilityLabel="Runtime" className="gap-2">
      {harnessOptions.map((option) => {
        const selected = option.value === value;
        return (
          <Pressable
            key={option.value}
            role="radio"
            accessibilityState={{ checked: selected, disabled }}
            accessibilityLabel={option.label}
            accessibilityHint={option.description}
            disabled={disabled}
            pressScale={false}
            onPress={() => {
              haptic("selection");
              onValueChange(option.value);
            }}
            className={cn(
              "flex-row items-center gap-3 rounded-lg border px-3 py-3",
              selected ? "border-primary" : "border-border",
            )}
          >
            <View className="min-w-0 flex-1 gap-0.5">
              <Text className="text-sm font-medium">{option.label}</Text>
              <Text className="text-xs text-muted-foreground">{option.description}</Text>
            </View>
            <Icon
              as={selected ? CircleDot : Circle}
              className={selected ? "size-4 text-primary" : "size-4 text-muted-foreground"}
            />
          </Pressable>
        );
      })}
    </View>
  );
}

/** A note about what only the desktop that runs the agent can do. */
export function DesktopNote({ text }: { text: string }) {
  return (
    <View className="flex-row items-start gap-2 rounded-md border border-border px-3 py-2">
      <Icon as={Laptop} className="mt-0.5 size-4 text-muted-foreground" />
      <Text className="flex-1 text-xs text-muted-foreground">{text}</Text>
    </View>
  );
}

/** Away from the desktop, the harness is set up on the desktop that runs the agent. */
export function HarnessDesktopNote({ harness }: { harness: HarnessKind }) {
  return (
    <DesktopNote
      text={`Open Substrate on the desktop where this agent will run to install ${harnessLabel(harness)} and connect your account.`}
    />
  );
}

/** A phone cannot list a harness's models; the agent uses the default until the desktop picks. */
export function ModelDesktopNote({ harness }: { harness: HarnessKind }) {
  return (
    <DesktopNote
      text={`Open Substrate on your desktop to see ${harnessLabel(harness)}'s models. Until then, the agent uses the default model.`}
    />
  );
}
