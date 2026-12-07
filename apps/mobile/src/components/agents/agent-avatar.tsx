import {
  BODY_EYES,
  decodeAvatarCode,
  type AmbientLevel,
  type Mood,
} from "@substrate/agent-avatars/config";
import { AgentAvatar } from "@substrate/agent-avatars/native";

import { useMemo } from "react";
import { View } from "react-native";

import { useAgentAvatarTheme } from "@/components/messaging/shared/agent-face";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import { Bot } from "lucide-react-native";

/** The web `AgentAvatarView` sizes, in px. */
const sizes = { xs: 20, sm: 24, md: 32, lg: 36, xl: 40, "2xl": 96 } as const;
const boxes = {
  xs: "size-5",
  sm: "size-6",
  md: "size-8",
  lg: "size-9",
  xl: "size-10",
  "2xl": "size-24",
} as const;
export type AgentAvatarSize = keyof typeof sizes;

/** The drawing is larger than its box, so a spin or a wave does not clip. */
const DRAWING_SCALE = 1.4;

/**
 * An agent's face in a box of the web size: its mood, ambient motion and poke response. Without a
 * code it shows the agent icon.
 */
export function AgentAvatarView({
  avatar,
  mood,
  size = "sm",
  ambient,
  animated = true,
  interactive = false,
  label,
  className,
}: {
  avatar: string | null;
  mood?: Mood;
  size?: AgentAvatarSize;
  ambient?: AmbientLevel;
  animated?: boolean;
  interactive?: boolean;
  label?: string;
  className?: string;
}) {
  const theme = useAgentAvatarTheme();
  const look = useMemo(() => (avatar ? decodeAvatarCode(avatar) : null), [avatar]);
  if (!look)
    return (
      <View
        accessible={!!label}
        accessibilityLabel={label}
        role={label ? "img" : undefined}
        className={cn(boxes[size], "items-center justify-center rounded-full bg-muted", className)}
      >
        <Icon as={Bot} className="size-3.5 text-muted-foreground" />
      </View>
    );
  const drawing = Math.round(sizes[size] * DRAWING_SCALE);
  const offset = (sizes[size] - drawing) / 2;
  return (
    <View className={cn(boxes[size], "shrink-0", className)}>
      <View
        pointerEvents={interactive ? "auto" : "none"}
        style={{ position: "absolute", left: offset, top: offset }}
      >
        <AgentAvatar
          {...look}
          {...theme}
          eyes={BODY_EYES[look.body]}
          mood={mood}
          size={drawing}
          ambient={ambient ?? (size === "xs" ? "off" : "subtle")}
          animated={animated}
          interactive={interactive}
          label={label}
        />
      </View>
    </View>
  );
}
