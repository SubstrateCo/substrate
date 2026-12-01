import { contextTargetTypes, type ContextTargetType } from "@substrate/contracts/context/input";
import { recordTypes } from "@substrate/contracts/records";

import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import type { ReactNode } from "react";

import { CalendarEventSheetContent } from "@/components/calendar/event/calendar-event-panel";
import { CompanyDetail } from "@/components/contacts/company-detail";
import { ContactDetail } from "@/components/contacts/contact-detail";
import { DealDetail } from "@/components/crm/deals/deal-detail";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ErrorState } from "@/components/feedback/error-state";
import { FileDetail } from "@/components/files/file-detail";
import { InteractionDetail } from "@/components/interactions/interaction-detail";
import { PageSheet, PageSheetHeader, PageSheetBody } from "@/components/layout/page-sheet";
import { PageSheetSuspendedContext } from "@/components/layout/page-sheet-context";
import { usePanelReturn } from "@/components/layout/use-panel-return";
import { RecordDetailLoading } from "@/components/records/record-detail-layout";
import { RowDetailsContent } from "@/components/tables/row-details";
import { TaskRecordContent } from "@/components/tasks/detail/task-record-sheet";
import { Button } from "@/components/ui/button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useNow } from "@/hooks/use-now";
import { recordLink } from "@/lib/navigation/record-links";
import { resourceState } from "@/lib/resource-state";
import { recordLabelsOptions } from "@/queries/context/links";
import { tableQueryOptions } from "@/queries/tables/options";

type SheetRecord = { kind: ContextTargetType; id: string; location?: string | null };

function sheetRecord(contactId?: string, interactionId?: string): SheetRecord | null {
  if (interactionId) return { kind: "contact_interaction", id: interactionId };
  if (contactId) return { kind: "contact", id: contactId };
  return null;
}

export function WorkspaceRecordSheet({
  contactId,
  interactionId,
  recordId,
  children,
}: {
  contactId?: string;
  interactionId?: string;
  recordId?: string;
  children: ReactNode;
}) {
  const dismiss = usePanelReturn();
  const { organizationId } = useWorkspaceScope();
  const query = useQuery(recordLabelsOptions(organizationId, recordId ? [recordId] : []));
  const state = resourceState(query);
  const label = state.data?.find((item) => item.id === recordId);
  const kind = contextTargetTypes.find((type) => type === label?.type);
  let record: SheetRecord | null = sheetRecord(contactId, interactionId);
  if (recordId) record = kind && label ? { kind, id: recordId, location: label.location } : null;
  const open = !!(recordId || record);
  let content;
  if (record) content = <RecordSheetContent key={record.id} record={record} />;
  else if (state.status === "loading") content = <RecordDetailLoading label="record" />;
  else
    content = (
      <RecordUnavailable
        onRetry={state.status === "error" ? () => void query.refetch() : undefined}
      />
    );
  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <PageSheetSuspendedContext.Provider value={open}>
        {children}
      </PageSheetSuspendedContext.Provider>
      <PageSheet
        open={open}
        label={record ? recordTypes[record.kind].label : "Record"}
        onOpenChange={(next) => {
          if (!next) dismiss({ record: undefined, contactId: undefined, interactionId: undefined });
        }}
      >
        {content}
      </PageSheet>
    </div>
  );
}

function RecordSheetContent({ record }: { record: SheetRecord }) {
  const { organizationId } = useWorkspaceScope();
  const now = useNow(record.kind === "calendar_event", 60_000);
  if (record.kind === "contact") return <ContactDetail entityId={record.id} />;
  if (record.kind === "file" || record.kind === "file_folder")
    return <FileDetail recordId={record.id} />;
  if (record.kind === "company") return <CompanyDetail entityId={record.id} />;
  if (record.kind === "deal") return <DealDetail entityId={record.id} />;
  if (record.kind === "calendar_event")
    return <CalendarEventSheetContent eventId={record.id} now={now} />;
  if (record.kind === "task" && record.location)
    return <TaskRecordContent projectEntityId={record.location} taskEntityId={record.id} />;
  if (record.kind === "task") return <RecordUnavailable />;
  if (record.kind === "table_row")
    return <RowSheetContent rowId={record.id} tableId={record.location ?? undefined} />;
  if (record.kind === "contact_interaction")
    return (
      <InteractionDetail
        key={record.id}
        entityId={record.id}
        renderContact={(contact) => <ContactNameLink contact={contact} />}
      />
    );
  return (
    <>
      <PageSheetHeader title={recordTypes[record.kind].label} />
      <PageSheetBody>
        <ContentNotice
          title="Open this record in its app"
          action={
            <Button asChild size="sm">
              <Link
                {...recordLink(organizationId, {
                  entityType: record.kind,
                  entityId: record.id,
                  location: record.location,
                })}
              >
                Open record
              </Link>
            </Button>
          }
        />
      </PageSheetBody>
    </>
  );
}

function RecordUnavailable({ onRetry }: { onRetry?: () => void }) {
  return (
    <>
      <PageSheetHeader title="Record" />
      <PageSheetBody>
        <ErrorState title="Record unavailable" onRetry={onRetry} />
      </PageSheetBody>
    </>
  );
}

function RowSheetContent({ rowId, tableId }: { rowId: string; tableId?: string }) {
  const { organizationId } = useWorkspaceScope();
  const query = useQuery(tableQueryOptions(organizationId, tableId));
  const state = resourceState(query);
  if (state.data)
    return <RowDetailsContent organizationId={organizationId} rowId={rowId} detail={state.data} />;
  if (state.status === "loading") return <RecordDetailLoading label="row" />;
  return (
    <RecordUnavailable
      onRetry={state.status === "error" ? () => void query.refetch() : undefined}
    />
  );
}

function ContactNameLink({ contact }: { contact: { entityId: string; name: string } }) {
  return (
    <Link
      to="."
      search={(previous) => ({
        ...previous,
        record: contact.entityId,
        contactId: undefined,
        interactionId: undefined,
      })}
      resetScroll={false}
      className="min-w-0 truncate underline-offset-4 hover:underline"
    >
      {contact.name}
    </Link>
  );
}
