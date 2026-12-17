import type { ReactNode } from "react";

import {
  TaskFilterLayout,
  TaskGroupHeaderLayout,
  taskRowAssigneeClassName,
  taskRowClassName,
  taskRowContentClassName,
  taskRowDueDateClassName,
} from "../list/task-list-layout";
import { projectTabs } from "../types";
import { SkeletonText } from "@/components/feedback/states/skeleton-text";
import { PageTabBar } from "@/components/layout/page-layout";
import { PageHeader } from "@/components/layout/page-layout/page-header";
import { pageSpacing } from "@/components/layout/page-layout/page-spacing";
import { Skeleton } from "@/components/ui/skeleton";
import { useMinWidth } from "@/hooks/media/use-min-width";
import { cva } from "class-variance-authority";

const rows = [48, 64, 40, 56, 72];

const headerVariants = cva("shrink-0", {
  variants: { desktop: { true: pageSpacing.inset } },
});

export function ProjectHeaderLayout({ children }: { children: ReactNode }) {
  const desktop = useMinWidth("md");
  return <div className={headerVariants({ desktop })}>{children}</div>;
}

export function ProjectLoading() {
  const mobile = !useMinWidth("md");
  return (
    <div
      role="status"
      aria-label="Loading project"
      className="flex min-h-0 w-full min-w-0 flex-1 flex-col overflow-hidden"
    >
      <div aria-hidden="true" className="flex min-h-0 flex-1 flex-col">
        <ProjectHeaderLayout>
          <PageHeader
            variant={mobile ? "pane" : "page"}
            bordered={false}
            icon={
              <div className="size-6 shrink-0">
                <Skeleton />
              </div>
            }
            title={<SkeletonText width="12rem" />}
          />
        </ProjectHeaderLayout>
        <PageTabBar variant={mobile ? "pane" : "page"}>
          <div className="flex h-8 items-center gap-1 p-0.75 text-sm font-medium text-muted-foreground">
            {projectTabs.map(({ value, label }) => (
              <span key={value} className="px-1.5">
                {label}
              </span>
            ))}
          </div>
        </PageTabBar>
        <section className="@container flex min-h-0 min-w-0 flex-1 flex-col">
          <TaskFilterLayout>
            <div className="h-8 w-72 max-w-full">
              <Skeleton />
            </div>
            <div className="h-8 w-40">
              <Skeleton />
            </div>
            <div className="h-8 w-36">
              <Skeleton />
            </div>
            <div className="h-8 w-28">
              <Skeleton />
            </div>
            <div className="ml-auto h-8 w-36">
              <Skeleton />
            </div>
          </TaskFilterLayout>
          <div className="min-h-0 flex-1 overflow-y-auto pb-6">
            <TaskGroupHeaderLayout>
              <div className="ml-6 size-4">
                <Skeleton />
              </div>
              <span className="text-sm">
                <SkeletonText width="6rem" />
              </span>
            </TaskGroupHeaderLayout>
            <ul>
              {rows.map((width) => (
                <li key={width} className={taskRowClassName}>
                  <div className="size-4 shrink-0">
                    <Skeleton />
                  </div>
                  <div className={taskRowContentClassName}>
                    <span className="min-w-0 flex-1">
                      <SkeletonText width={`${width}%`} />
                    </span>
                    <div className="size-5 shrink-0">
                      <Skeleton />
                    </div>
                    <span className={taskRowDueDateClassName}>
                      <SkeletonText width="3rem" />
                    </span>
                  </div>
                  <div className={taskRowAssigneeClassName}>
                    <div className="size-6 overflow-hidden rounded-full">
                      <Skeleton />
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </section>
      </div>
    </div>
  );
}
