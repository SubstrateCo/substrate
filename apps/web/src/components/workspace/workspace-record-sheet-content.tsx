import { recordTypes } from "@substrate/contracts/records";

import { Link } from "@tanstack/react-router";

import { CalendarEventSheetContent } from "@/components/calendar/event/calendar-event-panel";
import { CompanyDetail } from "@/components/contacts/company-detail";
import { ContactDetail } from "@/components/contacts/contact-detail";
import { DealDetail } from "@/components/crm/deals/deal-detail";
import { ContentNotice } from "@/components/feedback/content-notice";
import { FileDetail } from "@/components/files/file-detail";
import { InteractionDetail } from "@/components/interactions/interaction-detail";
import { IntentLink } from "@/components/layout/navigation/intent-link";
import { PageSheetHeader, PageSheetBody } from "@/components/layout/sheet/page-sheet";
import { RecordDetailLoading } from "@/components/records/detail/record-detail-layout";
import { RowDetailsContent } from "@/components/tables/row-details";
import { TaskRecordContent } from "@/components/tasks/detail/task-record-sheet";
import { Button } from "@/components/ui/button";
import { RecordUnavailable, type SheetRecord } from "@/components/workspace/workspace-record-sheet";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useNow } from "@/hooks/timing/use-now";
import { recordLink } from "@/lib/navigation/record-links";
import { resourceState } from "@/lib/resource-state";
import { useTableDetail } from "@/queries/tables/detail";

export function RecordSheetContent({ record }: { record: SheetRecord }) {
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
        renderContact={(contact) => (
          <IntentLink
            intent={{ organizationId, kind: "record", id: contact.entityId }}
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
          </IntentLink>
        )}
      />
    );
  return (
    <>
      <PageSheetHeader title={recordTypes[record.kind].label} />
      <PageSheetBody className="flex flex-col">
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

function RowSheetContent({ rowId, tableId }: { rowId: string; tableId?: string }) {
  const { organizationId } = useWorkspaceScope();
  const query = useTableDetail(organizationId, tableId);
  const state = resourceState(query);
  if (state.data)
    return <RowDetailsContent organizationId={organizationId} rowId={rowId} detail={state.data} />;
  if (state.status === "loading") return <RecordDetailLoading label="row" />;
  return (
    <RecordUnavailable onRetry={state.status === "error" ? () => query.refetch() : undefined} />
  );
}
