import { useRef, type ReactNode, type RefObject } from "react";

import { FileDropZone } from "@/components/attachments/file-drop-zone";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { Tag } from "@/components/feedback/badges/tag";
import { SkeletonText } from "@/components/feedback/states/skeleton-text";
import { MoreActionsTrigger } from "@/components/layout/actions/more-actions-trigger";
import { PageHeader } from "@/components/layout/page-header";
import { PageBody } from "@/components/layout/page-layout";
import { PropertyList } from "@/components/layout/record-section";
import { PageSheetHeader, PageSheetBody } from "@/components/layout/sheet/page-sheet";
import { usePageSheet } from "@/components/layout/sheet/page-sheet-context";
import { RecordPanelBar } from "@/components/records/panel/record-panel-bar";
import { useRecordPanel } from "@/components/records/panel/record-panel-context";
import { RecordPanelProvider } from "@/components/records/panel/record-panel-provider";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { Heading } from "@/components/ui/heading";
import type { RecordPanelType } from "@/lib/records/panel-sections";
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
  variant?: "destructive";
  onSelect: () => void;
};

type RecordHeaderTools = {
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
  /** Lets the person fold, hide, and show this kind of record's sections. */
  panel?: RecordPanelType;
};

export function RecordDetailLayout({ panel, ...props }: RecordLayoutProps) {
  const sheet = usePageSheet();
  const layout = sheet ? (
    <RecordSheetLayout label={sheet.label} {...props} />
  ) : (
    <RecordPageLayout {...props} />
  );
  if (!panel || props.loadingLabel) return layout;
  return <RecordPanelProvider type={panel}>{layout}</RecordPanelProvider>;
}

/** Files dropped anywhere on a panel attach to the record while its Attachments section is empty. */
function PanelDropZone({ children }: { children: ReactNode }) {
  const panel = useRecordPanel();
  if (!panel) return children;
  return (
    <FileDropZone disabled={!panel.fileDrop} onFiles={(files) => panel.fileDrop?.(files)}>
      {children}
    </FileDropZone>
  );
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
  const taskPanel = useRecordPanel()?.type === "task";
  const body = (
    <PanelDropZone>
      <div className="grid min-w-0 gap-8 wrap-anywhere">
        <div className={taskPanel ? "grid min-w-0 gap-4" : "grid min-w-0 gap-6"}>
          {title ?? (
            <RecordTitle name={name} archived={archived}>
              {summary}
            </RecordTitle>
          )}
          {properties}
          {!taskPanel && <RecordPanelBar />}
        </div>
        {children}
      </div>
    </PanelDropZone>
  );
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col *:data-[slot=page-header]:shrink-0">
      <PageSheetHeader
        title={headerTitle ?? label}
        actions={
          (tools || taskPanel) && (
            <>
              {taskPanel && <RecordPanelBar>{tools?.menu}</RecordPanelBar>}
              {tools?.edit && (
                <IconAction label="Edit" onClick={tools.edit.onEdit} disabled={tools.edit.disabled}>
                  <Pencil aria-hidden="true" />
                </IconAction>
              )}
              {tools?.open}
              {!taskPanel && tools?.menu}
            </>
          )
        }
      />
      {notice}
      <PageSheetBody className={taskPanel ? "px-6 py-6 max-sm:px-4" : undefined}>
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
}: Omit<RecordLayoutProps, "panel">) {
  const page = (
    <>
      {back}
      <PageHeader
        title={name}
        description={archived ? <Tag>Archived</Tag> : undefined}
        actions={
          tools && (
            <>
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
    <PageBody width="reading">
      {loadingLabel ? (
        <RecordLoadingStatus label={loadingLabel} className="space-y-6">
          {page}
        </RecordLoadingStatus>
      ) : (
        page
      )}
    </PageBody>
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
  finalAction,
}: {
  triggerRef: RefObject<HTMLButtonElement | null>;
  tools: RecordTool[];
  finalAction: RecordTool | null;
}) {
  // A dialog opens after the menu has handed focus back to its trigger, so the dialog returns
  // focus there when it closes instead of to the removed menu item.
  const pending = useRef<(() => void) | null>(null);
  if (!tools.length && !finalAction) return null;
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
        {finalAction && tools.length > 0 && <DropdownMenuSeparator />}
        {finalAction && <RecordToolItem tool={finalAction} onChoose={choose} />}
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
    <DropdownMenuItem variant={tool.variant} onSelect={() => onChoose(tool.onSelect)}>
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
        <div className="min-w-0">
          <Heading level={2} variant="record">
            <span className="block wrap-anywhere">{name}</span>
          </Heading>
        </div>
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
    <PanelDropZone>
      <div className="grid grid-cols-1 gap-6 @3xl:grid-cols-3">
        <div className="min-w-0 space-y-8 @3xl:col-span-2">
          <div className="space-y-6">
            {summary}
            <RecordPanelBar />
          </div>
          {children}
        </div>
        {properties}
      </div>
    </PanelDropZone>
  );
}
