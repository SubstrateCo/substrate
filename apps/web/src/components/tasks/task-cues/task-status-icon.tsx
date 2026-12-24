import { taskStatusValues } from "@substrate/contracts/tasks";

import type { Task } from "../types";
import { cn } from "cn";
import { Circle, Eye, CircleCheck, CircleDot, CircleX } from "lucide-react";

export function TaskStatusIcon({ status }: { status: Task["status"] }) {
  if (!taskStatusValues.includes(status)) return null;
  const Icon = {
    not_started: Circle,
    in_progress: CircleDot,
    in_review: Eye,
    completed: CircleCheck,
    canceled: CircleX,
  }[status];
  const color = {
    not_started: "text-muted-foreground",
    in_progress: "text-primary",
    in_review: "text-foreground",
    completed: "text-success",
    canceled: "text-muted-foreground",
  }[status];
  return <Icon aria-hidden="true" className={cn("size-4 shrink-0", color)} />;
}
