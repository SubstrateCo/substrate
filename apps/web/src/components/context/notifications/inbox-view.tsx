import type { ReactNode } from "react";

import { WorkConsoleLayout } from "@/components/agent-work/app/needs-you/work-console-layout";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { PageHeader } from "@/components/layout/page-header";
import { PageContent, PageLayout } from "@/components/layout/page-layout";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { X } from "lucide-react";

export type InboxSection = "focus" | "updates" | "assigned";

export function InboxView({
  section,
  onSection,
  count,
  truncated,
  hasUnreadUpdates,
  list,
  detail,
  toolbar,
  onClose,
}: {
  section: InboxSection;
  onSection: (section: InboxSection) => void;
  count: number;
  truncated: boolean;
  hasUnreadUpdates: boolean;
  list: ReactNode;
  detail?: ReactNode;
  toolbar?: ReactNode;
  onClose?: () => void;
}) {
  return (
    <PageLayout id="notifications" aria-label="Inbox">
      <PageContent className="max-md:pointer-coarse:[&_[data-size^=icon]]:min-w-11 max-md:pointer-coarse:[&_[data-slot=button]]:min-h-11 max-md:pointer-coarse:[&_[data-slot=select-trigger]]:min-h-11">
        <WorkConsoleLayout
          label="Inbox queue"
          header={
            <>
              <div className="flex shrink-0 items-center gap-2 border-b">
                <PageHeader
                  variant="pane"
                  bordered={false}
                  title="Inbox"
                  actions={
                    onClose && (
                      <IconAction label="Close inbox" onClick={onClose}>
                        <X aria-hidden="true" />
                      </IconAction>
                    )
                  }
                />
                <Tabs
                  value={section}
                  onValueChange={(value) => {
                    if (value === "focus" || value === "updates" || value === "assigned")
                      onSection(value);
                  }}
                >
                  <TabsList variant="line" aria-label="Inbox views">
                    <TabsTrigger value="focus">
                      Focus{" "}
                      {count > 0 && (
                        <span className="tabular-nums">
                          {count}
                          {truncated && "+"}
                        </span>
                      )}
                    </TabsTrigger>
                    <TabsTrigger value="updates" aria-label="Updates">
                      Updates
                      {hasUnreadUpdates && (
                        <span
                          role="img"
                          aria-label="Unread updates"
                          className="size-1.5 shrink-0 rounded-full bg-primary"
                        />
                      )}
                    </TabsTrigger>
                    <TabsTrigger value="assigned">Assigned</TabsTrigger>
                  </TabsList>
                </Tabs>
              </div>
              {toolbar}
            </>
          }
          list={list}
          detail={detail}
        />
      </PageContent>
    </PageLayout>
  );
}
