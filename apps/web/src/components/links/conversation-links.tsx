import { useQuery } from "@tanstack/react-query";

import { createContext, useContext, useState, type ReactNode } from "react";

import { groupLinks } from "./group-links";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { PageSheet, PageSheetBody, PageSheetHeader } from "@/components/layout/sheet/page-sheet";
import { LinkPreview } from "@/components/links/domain-link";
import { Pager } from "@/components/data-table/pagination/table-pagination";
import { useCursorPages } from "@/components/data-table/pagination/use-cursor-pages";
import { Timestamp } from "@/components/time/timestamp";
import { Button } from "@/components/ui/button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { resourceState } from "@/lib/resource-state";
import { conversationLinksOptions } from "@/queries/messaging/links";
import { Link2 } from "lucide-react";

type LinksTarget = {
  conversationId: string;
  onMessage: (messageId: string) => void;
};

const OpenLinks = createContext<((target: LinksTarget) => void) | null>(null);

/** A transient sheet replaces the record sheet, unmounting the button that opened it. */
export function ConversationLinksProvider({ children }: { children: ReactNode }) {
  const [target, setTarget] = useState<LinksTarget | null>(null);
  return (
    <OpenLinks value={setTarget}>
      {children}
      {target && (
        <ConversationLinksSheet
          {...target}
          open
          onOpenChange={(open) => {
            if (!open) setTarget(null);
          }}
        />
      )}
    </OpenLinks>
  );
}

export function ConversationLinks({ conversationId, onMessage }: LinksTarget) {
  const openLinks = useContext(OpenLinks);
  const [open, setOpen] = useState(false);
  const show = () => {
    if (openLinks) openLinks({ conversationId, onMessage });
    else setOpen(true);
  };
  return (
    <>
      <IconAction label="Shared links" onClick={show}>
        <Link2 />
      </IconAction>
      {!openLinks && (
        <ConversationLinksSheet
          conversationId={conversationId}
          onMessage={onMessage}
          open={open}
          onOpenChange={setOpen}
        />
      )}
    </>
  );
}

/** The shared links sheet, for a menu item that opens it without the header button. */
export function ConversationLinksSheet({
  conversationId,
  onMessage,
  open,
  onOpenChange: setOpen,
}: {
  conversationId: string;
  onMessage: (messageId: string) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <PageSheet open={open} onOpenChange={setOpen} label="Shared links" transient>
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
  const { status, data } = resourceState(query);
  const cursor = data?.nextCursor;
  const items = data?.items ?? [];
  const onRetry = () => void query.refetch();
  if (status === "loading") return <LoadingState label="Loading links" rows={3} />;
  if (status === "unavailable")
    return (
      <ContentNotice
        title="Links unavailable"
        description="This conversation was removed or you no longer have access."
      />
    );
  if (status === "error") return <ErrorState title="Couldn’t load links" onRetry={onRetry} />;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      {!items.length && (
        <ContentNotice
          icon={Link2}
          title="No shared links yet"
          description="Links shared in messages and replies appear here."
        />
      )}
      <ul className="space-y-4 empty:hidden">
        {items.map((source) => (
          <li key={source.messageId} className="space-y-1">
            <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
              <span>{source.authorName}</span>
              <Timestamp value={source.createdAt} />
              <Button variant="ghost" size="xs" onClick={() => onMessage(source.messageId)}>
                {source.threadId ? "Jump to reply" : "Jump to message"}
              </Button>
            </div>
            {groupLinks(source.links.map((link) => link.href)).map((link) => (
              <LinkPreview key={link.href} link={link} />
            ))}
          </li>
        ))}
      </ul>
      {items.length > 0 && (pages.pageIndex > 0 || cursor) && (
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
      )}
    </div>
  );
}
