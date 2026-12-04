import type { ReactNode } from "react";

import { IconAction } from "@/components/feedback/actions/icon-action";
import { PageHeader } from "@/components/layout/page-header";
import { Heading } from "@/components/ui/heading";
import { ArrowLeft } from "lucide-react";

export function InboxDetail({
  title,
  label,
  context,
  onBack,
  children,
}: {
  title: string;
  label: string;
  context?: ReactNode;
  onBack: () => void;
  children: ReactNode;
}) {
  return (
    <section aria-label="Inbox detail" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <PageHeader
        variant="pane"
        title={label}
        leading={
          <IconAction label="Back to inbox" onClick={onBack}>
            <ArrowLeft aria-hidden="true" />
          </IconAction>
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-6 md:px-8">
        <div className="mx-auto grid w-full max-w-2xl content-start gap-6">
          <div className="space-y-2">
            <Heading level={2} variant="record">
              {title}
            </Heading>
            {context && <div className="text-xs text-muted-foreground">{context}</div>}
          </div>
          {children}
        </div>
      </div>
    </section>
  );
}
