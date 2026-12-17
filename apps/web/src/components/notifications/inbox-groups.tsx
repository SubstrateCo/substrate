import { useId, type ReactNode } from "react";

import { navigateInboxRows } from "./inbox-model";
import { Heading } from "@/components/ui/heading";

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
  const prefix = useId();
  return (
    <section aria-label={label} className="grid min-w-0 gap-6" onKeyDown={navigateInboxRows}>
      {groups.map((group, index) => {
        const id = `${prefix}-${index}`;
        return (
          <section key={group.label} aria-labelledby={id} className="grid min-w-0 gap-1">
            <div className={counted ? "px-2.5" : "px-3"}>
              <Heading level={2} variant="label" id={id}>
                {group.label}{" "}
                {counted && <span className="tabular-nums">{group.items.length}</span>}
              </Heading>
            </div>
            <ul aria-labelledby={id} className="grid min-w-0 gap-px">
              {group.items.map(children)}
            </ul>
          </section>
        );
      })}
    </section>
  );
}
