import type { ReactNode } from "react";

import { navigateInboxRows } from "./inbox-model";
import { RecordSection } from "@/components/layout/record-section";

export function InboxGroups<T>({
  label,
  groups,
  counted,
  children,
}: {
  label: string;
  groups: { label: string; items: T[] }[];
  counted?: boolean;
  children: (item: T) => ReactNode;
}) {
  return (
    <section aria-label={label} className="grid min-w-0 gap-6" onKeyDown={navigateInboxRows}>
      {groups.map((group) => (
        <RecordSection
          key={group.label}
          title={group.label}
          count={counted ? group.items.length : undefined}
        >
          <ul aria-label={group.label} className="grid min-w-0 gap-px">
            {group.items.map(children)}
          </ul>
        </RecordSection>
      ))}
    </section>
  );
}
