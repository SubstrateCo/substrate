import { AgentAvatar, BODY_EYES, decodeAvatarCode } from "@substrate/agent-avatars";
import type { AmbientLevel, Mood } from "@substrate/agent-avatars/config";
import type { AgentAvatarCode } from "@substrate/contracts/agents";

import { memo } from "react";

import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { cva } from "class-variance-authority";
import { cn } from "cn";
import { Bot } from "lucide-react";

const agentAvatarSizes = { xs: 20, sm: 24, md: 32, lg: 36, xl: 40, "2xl": 96 } as const;
export type AgentAvatarSize = keyof typeof agentAvatarSizes;

type DecodedAvatar = ReturnType<typeof decodeAvatarCode>;
const AVATAR_DECODE_CACHE_MAX = 256;
const decodedAvatarCache = new Map<string, DecodedAvatar>();

function cachedDecodeAvatarCode(code: AgentAvatarCode): DecodedAvatar {
  if (decodedAvatarCache.has(code)) return decodedAvatarCache.get(code) ?? null;
  const decoded = decodeAvatarCode(code);
  if (decodedAvatarCache.size >= AVATAR_DECODE_CACHE_MAX) {
    const oldest = decodedAvatarCache.keys().next().value;
    if (oldest !== undefined) decodedAvatarCache.delete(oldest);
  }
  decodedAvatarCache.set(code, decoded);
  return decoded;
}

const boxVariants = cva("relative inline-block shrink-0", {
  variants: {
    size: {
      xs: "size-5",
      sm: "size-6",
      md: "size-8",
      lg: "size-9",
      xl: "size-10",
      "2xl": "size-24",
    },
  },
  defaultVariants: { size: "sm" },
});

export const AgentAvatarView = memo(function AgentAvatarView({
  avatar,
  mood,
  size = "sm",
  renderSize,
  ambient,
  animated = true,
  interactive = false,
  label,
  className,
}: {
  avatar: AgentAvatarCode | null;
  mood?: Mood;
  size?: AgentAvatarSize;
  renderSize?: number;
  ambient?: AmbientLevel;
  animated?: boolean;
  interactive?: boolean;
  label?: string;
  className?: string;
}) {
  const look = avatar ? cachedDecodeAvatarCode(avatar) : null;
  if (!look) {
    return (
      <span className={cn("relative inline-flex shrink-0", className)}>
        <Avatar
          role={label ? "img" : undefined}
          aria-label={label}
          aria-hidden={label ? undefined : true}
          variant="agent"
          size="sm"
        >
          <AvatarFallback>
            <Bot aria-hidden="true" className="size-3.5 group-data-[size=default]/avatar:size-5" />
          </AvatarFallback>
        </Avatar>
      </span>
    );
  }
  return (
    <span data-slot="agent-avatar" className={cn(boxVariants({ size }), className)}>
      <AgentAvatar
        {...look}
        eyes={BODY_EYES[look.body]}
        mood={mood}
        size={renderSize ?? Math.round(agentAvatarSizes[size] * 1.4)}
        ambient={ambient ?? (size === "xs" ? "off" : "subtle")}
        animated={animated}
        interactive={interactive}
        outline
        label={label}
        className="absolute top-1/2 left-1/2 -translate-1/2"
      />
    </span>
  );
});
