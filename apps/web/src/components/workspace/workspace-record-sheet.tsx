import { contextTargetTypes, type ContextTargetType } from "@substrate/contracts/context/input";
import { recordTypes } from "@substrate/contracts/records";

import { useQuery } from "@tanstack/react-query";

import { Suspense, type ReactNode } from "react";

import { ErrorState } from "@/components/feedback/states/error-state";
import { PageSheet, PageSheetHeader, PageSheetBody } from "@/components/layout/sheet/page-sheet";
import { PageSheetSuspendedContext } from "@/components/layout/sheet/page-sheet-context";
import { usePanelReturn } from "@/components/layout/sheet/use-panel-return";
import { RecordDetailLoading } from "@/components/records/detail/record-detail-layout";
// Every record type's detail view loads only once a sheet opens, not with the workspace shell.
import { LazyRecordSheetContent } from "@/components/workspace/lazy-surfaces";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { resourceState } from "@/lib/resource-state";
import { recordLabelsOptions } from "@/queries/context/links";

export type SheetRecord = { kind: ContextTargetType; id: string; location?: string | null };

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
  if (record)
    content = (
      <Suspense fallback={<RecordDetailLoading label="record" />}>
        <LazyRecordSheetContent key={record.id} record={record} />
      </Suspense>
    );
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

export function RecordUnavailable({ onRetry }: { onRetry?: () => void }) {
  return (
    <>
      <PageSheetHeader title="Record" />
      <PageSheetBody className="flex flex-col">
        <ErrorState title="Record unavailable" onRetry={onRetry} />
      </PageSheetBody>
    </>
  );
}
