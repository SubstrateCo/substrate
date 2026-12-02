import type { PresenceState } from "@substrate/contracts/presence";

import { PresenceIndicator } from "@/components/presence/presence-indicator";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { initials } from "@/lib/people/initials";
import { cva } from "class-variance-authority";
import { cn } from "cn";
import { UserRound } from "lucide-react";

const personAvatarVariants = cva("", {
  variants: {
    size: {
      sm: "size-6",
      xs: "size-5",
      md: "size-8",
      lg: "size-9",
      xl: "size-10",
    },
  },
  defaultVariants: { size: "sm" },
});

export type PersonAvatarSize = "xs" | "sm" | "md" | "lg" | "xl";

export function PersonAvatar({
  name,
  image,
  size = "sm",
  className,
  presence,
  presenceCompact,
}: {
  name?: string;
  image?: string | null;
  size?: PersonAvatarSize;
  className?: string;
  presence?: PresenceState | "unknown";
  presenceCompact?: boolean;
}) {
  if (!name && !image)
    return (
      <span
        aria-hidden="true"
        className={cn(
          "inline-block shrink-0 rounded-full border border-dashed border-muted-foreground/50",
          personAvatarVariants({ size }),
          className,
        )}
      />
    );
  return (
    <span
      className={cn("relative inline-flex shrink-0", personAvatarVariants({ size }), className)}
    >
      <Avatar
        aria-hidden="true"
        size={size === "sm" || size === "xs" ? size : "default"}
        className={personAvatarVariants({ size })}
      >
        {image && <AvatarImage src={image} alt="" />}
        <PersonAvatarFallback name={name} />
      </Avatar>
      {presence && <PresenceIndicator state={presence} compact={presenceCompact} />}
    </span>
  );
}

function PersonAvatarFallback({ name }: { name?: string }) {
  return (
    <AvatarFallback>
      {name?.trim() ? (
        initials(name)
      ) : (
        <UserRound
          aria-hidden="true"
          className="size-3.5 group-data-[size=default]/avatar:size-5"
        />
      )}
    </AvatarFallback>
  );
}
