import { useRef, type ReactNode, type RefObject } from "react";

import { CopyLink } from "@/components/context/links/copy-link";
import { IconAction } from "@/components/feedback/icon-action";
import { SkeletonText } from "@/components/feedback/skeleton-text";
import { Tag } from "@/components/feedback/tag";
import { MoreActionsTrigger } from "@/components/layout/more-actions-trigger";
import { PageHeader } from "@/components/layout/page-header";
import { PageSheetHeader, PageSheetBody } from "@/components/layout/page-sheet";
import { usePageSheet } from "@/components/layout/page-sheet-context";
import { PropertyList } from "@/components/layout/record-section";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { Heading } from "@/components/ui/heading";
import type { RecordLink } from "@/lib/navigation/record-links";
import { Pencil } from "lucide-react";

export function RecordDetailLoading({ label }: { label: string }) {
  return (
    <RecordDetailLayout
      loadingLabel={`Loading ${label}`}
      back={
        <div className="text-sm">
          <SkeletonText width="7rem" />
        </div>
      }
      name={<SkeletonText width="12rem" />}
      archived={false}
      summary={
        <RecordSummary>
          <SkeletonText width="20rem" />
        </RecordSummary>
      }
      properties={
        <RecordProperties>
          {[0, 1, 2].map((key) => (
            <div key={key} className="flex min-h-8 items-center gap-2">
              <SkeletonText width="4rem" />
              <SkeletonText width="8rem" />
            </div>
          ))}
        </RecordProperties>
      }
    />
  );
}

export type RecordTool = {
  label: string;
  icon: ReactNode;
  onSelect: () => void;
};

type RecordHeaderTools = {
  link?: RecordLink;
  edit?: { onEdit: () => void; disabled: boolean };
  open?: ReactNode;
  menu?: ReactNode;
};

type RecordLayoutProps = {
  tools?: RecordHeaderTools;
  headerTitle?: ReactNode;
  title?: ReactNode;
  back?: ReactNode;
  name: ReactNode;
  archived: boolean;
  summary?: ReactNode;
  properties?: ReactNode;
  notice?: ReactNode;
  children?: ReactNode;
  loadingLabel?: string;
};

export function RecordDetailLayout(props: RecordLayoutProps) {
  const sheet = usePageSheet();
  if (sheet) return <RecordSheetLayout label={sheet.label} {...props} />;
  return <RecordPageLayout {...props} />;
}

function RecordSheetLayout({
  label,
  headerTitle,
  title,
  tools,
  name,
  archived,
  summary,
  properties,
  notice,
  children,
  loadingLabel,
}: RecordLayoutProps & { label: string }) {
  const body = (
    <div className="grid min-w-0 gap-6 wrap-anywhere">
      {title ?? (
        <RecordTitle name={name} archived={archived}>
          {summary}
        </RecordTitle>
      )}
      {properties}
      {children}
    </div>
  );
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col *:data-[slot=page-header]:shrink-0">
      <PageSheetHeader
        title={headerTitle ?? label}
        actions={
          tools && (
            <>
              {tools.edit && (
                <IconAction label="Edit" onClick={tools.edit.onEdit} disabled={tools.edit.disabled}>
                  <Pencil aria-hidden="true" />
                </IconAction>
              )}
              {tools.link && <CopyLink link={tools.link} grouped />}
              {tools.open}
              {tools.menu}
            </>
          )
        }
      />
      {notice}
      <PageSheetBody>
        {loadingLabel ? (
          <RecordLoadingStatus label={loadingLabel}>{body}</RecordLoadingStatus>
        ) : (
          body
        )}
      </PageSheetBody>
    </div>
  );
}

function RecordPageLayout({
  tools,
  back,
  name,
  archived,
  summary,
  properties,
  notice,
  children,
  loadingLabel,
}: RecordLayoutProps) {
  const page = (
    <>
      {back}
      <PageHeader
        title={name}
        description={archived ? <Tag>Archived</Tag> : undefined}
        actions={
          tools && (
            <>
              {tools.link && <CopyLink link={tools.link} grouped />}
              {tools.open}
              {tools.edit && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={tools.edit.onEdit}
                  disabled={tools.edit.disabled}
                >
                  <Pencil aria-hidden="true" />
                  Edit
                </Button>
              )}
              {tools.menu}
            </>
          )
        }
      />
      {notice}
      <RecordPageBody summary={summary} properties={properties}>
        {children}
      </RecordPageBody>
    </>
  );
  return (
    <div className="min-h-0 min-w-0 flex-1 overflow-y-auto p-4 sm:p-6">
      <div className="mx-auto max-w-4xl space-y-6">
        {loadingLabel ? (
          <RecordLoadingStatus label={loadingLabel} className="space-y-6">
            {page}
          </RecordLoadingStatus>
        ) : (
          page
        )}
      </div>
    </div>
  );
}

function RecordLoadingStatus({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div role="status" aria-label={label}>
      <div aria-hidden="true" className={className}>
        {children}
      </div>
    </div>
  );
}

export function RecordActionsMenu({
  triggerRef,
  tools,
  archive,
}: {
  triggerRef: RefObject<HTMLButtonElement | null>;
  tools: RecordTool[];
  archive: RecordTool | null;
}) {
  // A dialog opens after the menu has handed focus back to its trigger, so the dialog returns
  // focus there when it closes instead of to the removed menu item.
  const pending = useRef<(() => void) | null>(null);
  if (!tools.length && !archive) return null;
  function choose(run: () => void) {
    pending.current = run;
  }
  return (
    <DropdownMenu>
      <MoreActionsTrigger triggerRef={triggerRef} />
      <DropdownMenuContent
        align="end"
        onCloseAutoFocus={(event) => {
          const run = pending.current;
          pending.current = null;
          if (!run) return;
          event.preventDefault();
          triggerRef.current?.focus();
          run();
        }}
      >
        {tools.map((tool) => (
          <RecordToolItem key={tool.label} tool={tool} onChoose={choose} />
        ))}
        {archive && tools.length > 0 && <DropdownMenuSeparator />}
        {archive && <RecordToolItem tool={archive} onChoose={choose} />}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function RecordToolItem({
  tool,
  onChoose,
}: {
  tool: RecordTool;
  onChoose: (run: () => void) => void;
}) {
  return (
    <DropdownMenuItem onSelect={() => onChoose(tool.onSelect)}>
      {tool.icon}
      {tool.label}
    </DropdownMenuItem>
  );
}

export function RecordTitle({
  name,
  archived,
  children,
}: {
  name: ReactNode;
  archived: boolean;
  children?: ReactNode;
}) {
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-start gap-2">
        <Heading level={2} variant="record" className="min-w-0 wrap-anywhere">
          {name}
        </Heading>
        {archived && <Tag className="mt-0.5 shrink-0">Archived</Tag>}
      </div>
      {children}
    </div>
  );
}

export function RecordSummary({ children }: { children: ReactNode }) {
  return <div className="min-w-0 wrap-anywhere">{children}</div>;
}

export function RecordProperties({ children }: { children: ReactNode }) {
  return (
    <aside aria-label="Record details" className="min-w-0">
      <PropertyList>{children}</PropertyList>
    </aside>
  );
}

function RecordPageBody({
  summary,
  children,
  properties,
}: {
  summary?: ReactNode;
  children?: ReactNode;
  properties?: ReactNode;
}) {
  return (
    <div className="grid grid-cols-1 gap-6 @3xl:grid-cols-3">
      <div className="min-w-0 space-y-6 @3xl:col-span-2">
        {summary}
        {children}
      </div>
      {properties}
    </div>
  );
}
