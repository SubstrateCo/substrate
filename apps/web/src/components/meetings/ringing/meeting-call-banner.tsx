import type { ReactNode } from "react";

import { PersonAvatar } from "@/components/people/person-avatar";
import { cn } from "cn";

/** Shared call banner shell used for incoming ring cards and outgoing call status rows. */
export function MeetingCallBanner({
  variant = "inline",
  avatarName,
  icon,
  title,
  detail,
  actions,
  ariaLabel,
}: {
  variant?: "inline" | "card";
  avatarName?: string;
  icon?: ReactNode;
  title: string;
  detail?: string;
  actions?: ReactNode;
  ariaLabel?: string;
}) {
  const card = variant === "card";
  const Tag = card ? "section" : "div";
  return (
    <Tag
      role={card ? "region" : undefined}
      aria-label={card ? ariaLabel : undefined}
      className={cn("flex min-w-0 items-center gap-3", card ? "flex-wrap px-4 py-3" : "flex-1")}
    >
      {avatarName && <PersonAvatar name={avatarName} size="md" />}
      <div
        role={card ? undefined : "status"}
        className={cn("min-w-0 flex-1", !card && "flex items-center gap-2 text-xs")}
      >
        <p className={cn("flex items-center gap-2 font-medium", card ? "text-sm" : "shrink-0")}>
          {icon}
          <span className={card ? "truncate" : undefined}>{title}</span>
        </p>
        {detail && <p className="truncate text-xs text-muted-foreground">{detail}</p>}
      </div>
      {actions && <div className={card ? "flex gap-2" : "shrink-0"}>{actions}</div>}
    </Tag>
  );
}
