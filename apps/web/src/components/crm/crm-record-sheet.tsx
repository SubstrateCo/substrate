import { DealDetail } from "./deals/deal-detail";
import { PageSheet } from "@/components/layout/sheet/page-sheet";

export type CrmSheetRecord = { kind: "deal"; entityId: string };

export function CrmRecordSheet({
  record,
  onClose,
}: {
  record: CrmSheetRecord | null;
  onClose: () => void;
}) {
  return (
    <PageSheet
      open={!!record}
      label="Deal"
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      {record && <DealDetail key={record.entityId} entityId={record.entityId} />}
    </PageSheet>
  );
}
