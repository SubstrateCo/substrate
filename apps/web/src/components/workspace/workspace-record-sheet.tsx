import { contextEntityTypes, type ContextEntityType } from "@substrate/contracts/context/input";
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

export type SheetRecord = { kind: ContextEntityType; id: string; location?: string | null };

export function WorkspaceRecordSheet({
  contactId,
  recordId,
  children,
}: {
  contactId?: string;
  recordId?: string;
  children: ReactNode;
}) {
  const dismiss = usePanelReturn();
  const { organizationId } = useWorkspaceScope();
  const query = useQuery(recordLabelsOptions(organizationId, recordId ? [recordId] : []));
  const state = resourceState(query);
  const label = state.data?.find((item) => item.id === recordId);
  const kind = contextEntityTypes.find((type) => type === label?.type);
  let record: SheetRecord | undefined;
  if (recordId) {
    if (kind && label) record = { kind, id: recordId, location: label.location };
  } else if (contactId) record = { kind: "contact", id: contactId };
  const open = !!(recordId || contactId);
  const loading = <RecordDetailLoading label="record" />;
  let content;
  if (record)
    content = (
      <Suspense fallback={loading}>
        <LazyRecordSheetContent key={record.id} record={record} />
      </Suspense>
    );
  else if (state.status === "loading") content = loading;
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
          if (!next) dismiss({ record: undefined, contactId: undefined });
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
      <PageSheetBody>
        <ErrorState title="Record unavailable" onRetry={onRetry} />
      </PageSheetBody>
    </>
  );
}
