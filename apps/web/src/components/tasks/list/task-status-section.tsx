import type { TaskStatus } from "@substrate/contracts/tasks";

import type { ReactNode } from "react";

import { TaskGroupHeaderLayout } from "./task-list-layout";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { Heading } from "@/components/ui/heading";
import { Pressable } from "@/components/ui/pressable";
import { preferences, usePreference } from "@/lib/device-preferences";
import { ChevronRight, Plus } from "lucide-react";

export function TaskStatusSection({
  id,
  projectId,
  sectionKey,
  label,
  icon,
  count,
  onCreate,
  children,
}: {
  id: string;
  projectId: string;
  sectionKey: TaskStatus | `configured:${string}`;
  label: string;
  icon?: ReactNode;
  count: number;
  onCreate?: () => void;
  children: ReactNode;
}) {
  const sections = preferences.taskSections(projectId);
  const collapsed = usePreference(sections);
  const open = !collapsed[sectionKey];
  return (
    <>
      <TaskGroupHeaderLayout>
        <div className="min-w-0 flex-1">
          <Heading level={2} variant="inherit">
            <span className="grid w-fit max-w-full min-w-0 grid-cols-1">
              <Pressable
                // oxlint-disable-next-line deslop/no-shape-in-symbol-names -- focusShape selects the approved focus-ring geometry policy.
                focusShape="control"
                aria-expanded={open}
                aria-controls={id}
                onClick={() => sections.write({ ...collapsed, [sectionKey]: open })}
              >
                <span className="relative flex h-8 items-center gap-1.5 rounded-md px-1.5 text-sm font-medium">
                  <ChevronRight
                    aria-hidden="true"
                    className={`absolute -left-3 size-3 text-muted-foreground transition-transform duration-150 ease-out group-focus-within/header:opacity-100 group-hover/header:opacity-100 @md:static [@media(hover:hover)]:opacity-0 ${open ? "rotate-90" : ""}`}
                  />
                  {icon}
                  <span id={`${id}-label`} className="truncate">
                    {label}
                  </span>
                  <span className="font-normal text-muted-foreground tabular-nums">{count}</span>
                </span>
              </Pressable>
            </span>
          </Heading>
        </div>
        {onCreate && (
          <span className="transition-opacity duration-150 group-hover/header:opacity-100 has-focus-visible:opacity-100 [@media(hover:hover)]:opacity-0">
            <IconAction size="icon-xs" label={`Add task to ${label}`} onClick={onCreate}>
              <Plus aria-hidden="true" />
            </IconAction>
          </span>
        )}
      </TaskGroupHeaderLayout>
      <ul id={id} hidden={!open} className="divide-y divide-border/50">
        {open && children}
      </ul>
    </>
  );
}
