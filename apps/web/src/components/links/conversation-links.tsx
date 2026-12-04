import { useQuery } from "@tanstack/react-query";

import { useState } from "react";

import { ConversationLinksView } from "./conversation-links-view";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { PageSheet, PageSheetBody, PageSheetHeader } from "@/components/layout/sheet/page-sheet";
import { Pager } from "@/components/table/pagination/table-pagination";
import { useCursorPages } from "@/components/table/pagination/use-cursor-pages";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { resourceState } from "@/lib/resource-state";
import { conversationLinksOptions } from "@/queries/messaging/links";
import { Link2 } from "lucide-react";

export function ConversationLinks({
  conversationId,
  onMessage,
}: {
  conversationId: string;
  onMessage: (messageId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <IconAction label="Shared links" onClick={() => setOpen(true)}>
        <Link2 />
      </IconAction>
      <PageSheet open={open} onOpenChange={setOpen} label="Shared links">
        <PageSheetHeader title="Shared links" />
        <PageSheetBody className="flex flex-col">
          {open && (
            <ConversationLinksContent
              key={conversationId}
              conversationId={conversationId}
              onMessage={(id) => {
                setOpen(false);
                onMessage(id);
              }}
            />
          )}
        </PageSheetBody>
      </PageSheet>
    </>
  );
}

function ConversationLinksContent({
  conversationId,
  onMessage,
}: {
  conversationId: string;
  onMessage: (messageId: string) => void;
}) {
  const { organizationId } = useWorkspaceScope();
  const pages = useCursorPages<string>();
  const query = useQuery(conversationLinksOptions(organizationId, conversationId, pages.cursor));
  const resource = resourceState(query);
  const cursor = resource.data?.nextCursor;
  return (
    <ConversationLinksView
      state={resource.status}
      items={resource.data?.items ?? []}
      onRetry={() => void query.refetch()}
      onMessage={onMessage}
      pager={
        (pages.pageIndex > 0 || cursor) && (
          <Pager
            name="Shared links"
            pageIndex={pages.pageIndex}
            pageCount={-1}
            canPrevious={pages.pageIndex > 0}
            canNext={!!cursor}
            disabled={query.isFetching}
            onPageChange={(index) => {
              if (index < pages.pageIndex) pages.previous();
              else if (cursor) pages.next(cursor);
            }}
          />
        )
      }
    />
  );
}
