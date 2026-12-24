import type { ReadRelationsInput } from "@substrate/contracts/objects/relations";

import { useRecordFieldValues } from "./use-record-field-values";

export function RecordFieldValues(props: ReadRelationsInput & { canEdit: boolean }) {
  const { fields, notice } = useRecordFieldValues(props);
  if (!notice && !Object.keys(fields).length) return null;
  return (
    <div className="grid min-w-0 gap-2">
      {notice}
      {Object.values(fields)}
    </div>
  );
}
