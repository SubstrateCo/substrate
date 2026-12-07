import type { WorkStatus, WorkTone } from "@substrate/contracts/agent-work/presentation/status";

import { useEffect } from "react";
import { View } from "react-native";

import { AgentAvatarView } from "@/components/agents/agent-avatar";
import { timing } from "@/components/motion/curves";
import { useReduceMotion } from "@/components/motion/reduced-motion";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import {
  Check,
  ChevronRight,
  CircleAlert,
  Hand,
  Minus,
  Square,
  type LucideIcon,
} from "lucide-react-native";
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";

/** Text colour of each work tone, as the web `toneText`. */
export const toneText: Record<WorkTone, string> = {
  idle: "text-muted-foreground",
  muted: "text-muted-foreground",
  done: "text-muted-foreground",
  working: "text-primary",
  attention: "text-warning-text",
  failed: "text-destructive",
};

const indicatorTones = { working: "bg-primary", attention: "bg-warning" };
const indicatorLabels = { working: "Agent is working", attention: "Agent needs you" };

/**
 * The dot on an agent's avatar while it works or needs the owner. Place it inside a `relative`
 * avatar container. Other tones show nothing.
 */
export function WorkIndicator({
  tone,
  label,
  compact = false,
}: {
  tone: WorkTone;
  label?: string;
  compact?: boolean;
}) {
  if (tone !== "working" && tone !== "attention") return null;
  return (
    <View
      accessible
      role="img"
      accessibilityLabel={label ?? indicatorLabels[tone]}
      className={cn(
        "absolute rounded-full border",
        compact
          ? "-bottom-0.5 -right-0.5 size-2.5 border-sidebar"
          : "bottom-0 right-0 size-3 border-surface",
        indicatorTones[tone],
      )}
    />
  );
}

type TagTone = "default" | "working" | "success" | "warning" | "destructive";

const tagFrames: Record<TagTone, string> = {
  default: "border-border",
  working: "border-border",
  success: "border-border",
  warning: "border-warning/50 bg-warning/10",
  destructive: "border-destructive/40 bg-destructive/5",
};
const tagTexts: Record<TagTone, string> = {
  default: "text-muted-foreground",
  working: "text-foreground",
  success: "text-success",
  warning: "text-warning-text",
  destructive: "text-destructive",
};

/** The pulsing dot of a working tag; still under reduced motion. */
function WorkingDot() {
  const reduceMotion = useReduceMotion();
  const opacity = useSharedValue(1);
  useEffect(() => {
    // The web `animate-pulse`: opacity to 50% and back every 2s.
    opacity.set(withRepeat(withTiming(0.5, timing(1000, reduceMotion)), -1, true));
    return () => cancelAnimation(opacity);
  }, [opacity, reduceMotion]);
  const style = useAnimatedStyle(() => ({ opacity: opacity.get() }));
  return (
    <View className="size-3 items-center justify-center">
      <Animated.View style={style}>
        <View className="size-1.5 rounded-full bg-primary" />
      </Animated.View>
    </View>
  );
}

/** A small bordered label, as the web `Tag`. */
export function Tag({
  tone = "default",
  icon,
  label,
}: {
  tone?: TagTone;
  icon?: LucideIcon;
  label: string;
}) {
  return (
    <View
      className={cn(
        "max-w-full shrink flex-row items-center gap-1 self-start rounded-md border px-1.5 py-0.5",
        tagFrames[tone],
      )}
    >
      {icon ? <Icon as={icon} className={cn("size-3", tagTexts[tone])} /> : null}
      {!icon && tone === "working" ? <WorkingDot /> : null}
      <Text className={cn("shrink text-xs", tagTexts[tone])} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

const statusTones: Record<WorkTone, { tone: TagTone; icon?: LucideIcon }> = {
  working: { tone: "working" },
  done: { tone: "success", icon: Check },
  failed: { tone: "destructive", icon: CircleAlert },
  attention: { tone: "warning", icon: Hand },
  idle: { tone: "default", icon: Square },
  muted: { tone: "default", icon: Minus },
};

export function WorkStatusTag({ status }: { status: WorkStatus }) {
  const { tone, icon } = statusTones[status.tone];
  return <Tag tone={tone} icon={icon} label={status.label} />;
}

export function AttentionAgentAvatar({ avatar, name }: { avatar: string | null; name: string }) {
  return <AgentAvatarView avatar={avatar} size="sm" label={name} />;
}

/** A diagnostic behind a disclosure, as the web `TechnicalDetails`. */
export function TechnicalDetails({ children }: { children: string }) {
  return (
    <Collapsible>
      <CollapsibleTrigger className="min-h-8 flex-row items-center gap-1 self-start">
        <Icon as={ChevronRight} className="size-3.5 text-muted-foreground" />
        <Text className="text-xs font-medium text-muted-foreground">Technical details</Text>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <View className="mt-1.5 max-h-40 rounded-md bg-muted px-2.5 py-2">
          <Text className="font-mono text-xs text-muted-foreground" selectable>
            {children}
          </Text>
        </View>
      </CollapsibleContent>
    </Collapsible>
  );
}

/** A red message under a failed action. */
export function ActionError({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <View accessibilityRole="alert" className="flex-row items-start gap-1.5">
      <Icon as={CircleAlert} className="mt-px size-3.5 text-destructive" />
      <Text className="flex-1 text-xs text-destructive">{message}</Text>
    </View>
  );
}
