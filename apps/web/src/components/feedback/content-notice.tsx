import type { ComponentProps, ReactNode } from "react";

import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Heading } from "@/components/ui/heading";
import { cn } from "cn";
import { Inbox, type LucideIcon } from "lucide-react";

export function ContentNotice({
  title,
  description,
  icon: Icon = Inbox,
  action,
  variant = "pane",
  tone = "default",
  align = "center",
  ...accessibility
}: {
  title: string;
  description?: ReactNode;
  icon?: LucideIcon;
  action?: ReactNode;
  variant?: "pane" | "compact" | "inline";
  tone?: "default" | "error";
  /** `start` lines an empty notice up with the group title above it, as in a sidebar group. */
  align?: "center" | "start";
} & Pick<ComponentProps<"div">, "id" | "aria-label" | "aria-description">) {
  const role = tone === "error" ? "alert" : "status";
  // Empty and unavailable states sit in the center of their area. Errors stay beside the
  // content they belong to.
  const centered = tone === "default" && align === "center";
  if (variant === "inline")
    return (
      <div
        {...accessibility}
        role={role}
        className={cn(
          "flex flex-wrap items-center gap-x-2 text-sm",
          tone === "error" ? "text-destructive" : "text-muted-foreground",
          centered && "w-full justify-center text-center",
        )}
      >
        <span>{title}</span>
        {action}
      </div>
    );
  const media = (
    <EmptyMedia variant={tone === "error" ? "error" : "icon"}>
      <Icon aria-hidden="true" />
    </EmptyMedia>
  );
  const heading = (
    <>
      <EmptyTitle>
        <Heading level={2} variant="inherit">
          {title}
        </Heading>
      </EmptyTitle>
      {description && <EmptyDescription>{description}</EmptyDescription>}
    </>
  );
  const actions = action && <EmptyContent>{action}</EmptyContent>;
  if (variant === "compact")
    return (
      <div
        {...accessibility}
        role={role}
        className={cn(
          "flex gap-3",
          centered ? "w-full flex-col items-center text-center" : "items-start",
        )}
      >
        {media}
        <div className={cn("min-w-0 space-y-3", centered && "flex flex-col items-center")}>
          <div className="space-y-1">{heading}</div>
          {actions}
        </div>
      </div>
    );
  return (
    <Empty {...accessibility} role={role}>
      <EmptyHeader>
        {media}
        {heading}
      </EmptyHeader>
      {actions}
    </Empty>
  );
}
