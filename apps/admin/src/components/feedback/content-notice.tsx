import type { ReactNode } from "react";

import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Heading } from "@/components/ui/heading";
import { Inbox } from "lucide-react";

export function ContentNotice({
  title,
  description,
  action,
  tone = "default",
}: {
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  tone?: "default" | "error";
}) {
  const role = tone === "error" ? "alert" : "status";
  const media = tone === "error" ? "error" : "icon";
  const details = description && (
    <EmptyDescription className="wrap-break-word">{description}</EmptyDescription>
  );
  return (
    <Empty role={role}>
      <EmptyHeader>
        <EmptyMedia variant={media}>
          <Inbox aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle>
          <Heading level={2} variant="inherit">
            {title}
          </Heading>
        </EmptyTitle>
        {details}
      </EmptyHeader>
      {action && <EmptyContent>{action}</EmptyContent>}
    </Empty>
  );
}
