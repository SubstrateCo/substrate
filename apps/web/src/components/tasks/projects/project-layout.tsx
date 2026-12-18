import {
  TaskGroupHeaderLayout,
  TaskRowShell,
  taskRowContentClassName,
  taskRowDueDateClassName,
} from "../list/task-list-layout";
import { projectTabs } from "../types";
import { SkeletonText } from "@/components/feedback/states/skeleton-text";
import { PageTabBar, PageToolbar } from "@/components/layout/page-layout";
import { ResponsivePageHeader } from "@/components/layout/page-layout/page-header";
import { Skeleton } from "@/components/ui/skeleton";

const rows = [48, 64, 40, 56, 72];

export function ProjectLoading() {
  return (
    <div
      role="status"
      aria-label="Loading project"
      className="flex min-h-0 w-full min-w-0 flex-1 flex-col overflow-hidden"
    >
      <div aria-hidden="true" className="flex min-h-0 flex-1 flex-col">
        <ResponsivePageHeader
          bordered={false}
          icon={
            <div className="size-6 shrink-0">
              <Skeleton />
            </div>
          }
          title={<SkeletonText width="12rem" />}
        />
        <PageTabBar>
          <div className="flex h-8 items-center gap-1 p-0.75 text-sm font-medium text-muted-foreground">
            {projectTabs.map(({ value, label }) => (
              <span key={value} className="px-1.5">
                {label}
              </span>
            ))}
          </div>
        </PageTabBar>
        <section className="@container flex min-h-0 min-w-0 flex-1 flex-col">
          <PageToolbar variant="pane">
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
          </PageToolbar>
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
                <TaskRowShell
                  key={width}
                  leading={
                    <div className="size-4 shrink-0">
                      <Skeleton />
                    </div>
                  }
                  trailing={
                    <div className="size-6 overflow-hidden rounded-full">
                      <Skeleton />
                    </div>
                  }
                >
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
                </TaskRowShell>
              ))}
            </ul>
          </div>
        </section>
      </div>
    </div>
  );
}
