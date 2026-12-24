import type { LookupCell } from "@substrate/contracts/objects/relations";

import { Tag } from "@/components/feedback/badges/tag";
import { NotSet } from "@/components/layout/record-section";

export function LookupValue({ values }: Pick<LookupCell, "values">) {
  if (!values.length) return <NotSet />;
  return (
    <div className="flex min-w-0 flex-wrap gap-1">
      {values.map((value, index) => (
        <Tag key={index}>{value === null || value === "" ? <NotSet /> : String(value)}</Tag>
      ))}
    </div>
  );
}
