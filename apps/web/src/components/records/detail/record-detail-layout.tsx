import { useRef, type ReactNode, type RefObject } from "react";

import { FileDropZone } from "@/components/attachments/file-drop-zone";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { Tag } from "@/components/feedback/badges/tag";
import { SkeletonText } from "@/components/feedback/states/skeleton-text";
import { MoreActionsTrigger } from "@/components/layout/actions/more-actions-trigger";
import { PageBody } from "@/components/layout/page-layout";
import { PageHeader } from "@/components/layout/page-layout/page-header";
import { PropertyList } from "@/components/layout/record-section";
import { PageSheetBody, PageSheetHeader } from "@/components/layout/sheet/page-sheet";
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

export type RecordTool = {
  label: string;
  icon: ReactNode;
  variant?: "destructive";
  onSelect: () => void;
};

type RecordLayoutProps = {
  tools?: { edit?: { onEdit: () => void; disabled: boolean }; open?: ReactNode; menu?: ReactNode };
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
  panel?: RecordPanelType;
};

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

function PanelDropZone({ children }: { children: ReactNode }) {
  const panel = useRecordPanel();
  if (!panel) return children;
  return (
    <FileDropZone disabled={!panel.fileDrop} onFiles={(files) => panel.fileDrop?.(files)}>
      {children}
    </FileDropZone>
  );
}

function wrapLoading(label: string | undefined, children: ReactNode, className?: string) {
  if (!label) return children;
  return (
    <div role="status" aria-label={label}>
      <div aria-hidden="true" className={className}>
        {children}
      </div>
    </div>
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
  const panel = useRecordPanel()?.type;
  const taskPanel = panel === "task";
  const directory = panel === "contact" || panel === "company";
  const body = (
    <PanelDropZone>
      <div
        className={
          directory
            ? "mx-auto grid w-full max-w-2xl min-w-0 gap-6 wrap-anywhere"
            : "grid min-w-0 gap-8 wrap-anywhere"
        }
      >
        <div className={taskPanel ? "grid min-w-0 gap-4" : "grid min-w-0 gap-6"}>
          {title ?? (
            <RecordTitle name={name} archived={archived}>
              {summary}
            </RecordTitle>
          )}
          {properties}
          {!taskPanel && !directory && <RecordPanelBar />}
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
              {directory && <RecordPanelBar />}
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
      <PageSheetBody>{wrapLoading(loadingLabel, body)}</PageSheetBody>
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
    </>
  );
  return <PageBody width="reading">{wrapLoading(loadingLabel, page, "space-y-6")}</PageBody>;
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
  const pending = useRef<(() => void) | null>(null);
  if (!tools.length && !finalAction) return null;
  const item = (tool: RecordTool) => (
    <DropdownMenuItem
      key={tool.label}
      variant={tool.variant}
      onSelect={() => {
        pending.current = tool.onSelect;
      }}
    >
      {tool.icon}
      {tool.label}
    </DropdownMenuItem>
  );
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
        {tools.map(item)}
        {finalAction && tools.length > 0 && <DropdownMenuSeparator />}
        {finalAction && item(finalAction)}
      </DropdownMenuContent>
    </DropdownMenu>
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
  const panel = useRecordPanel()?.type;
  const directory = panel === "contact" || panel === "company";
  return (
    <div className="grid gap-2">
      <div
        className={
          directory
            ? "flex flex-wrap items-center justify-center gap-2"
            : "flex flex-wrap items-start gap-2"
        }
      >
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
